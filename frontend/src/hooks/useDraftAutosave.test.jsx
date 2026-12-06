import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../lib/drafts', () => ({
  saveDraft: vi.fn(),
  clearDraft: vi.fn(),
  saveDraftOnUnload: vi.fn(),
}))

import { clearDraft, saveDraft, saveDraftOnUnload } from '../lib/drafts'
import useDraftAutosave, { AUTOSAVE_DELAY, RETRY_DELAY } from './useDraftAutosave'

const base = { slug: 'abc', enabled: true, dirty: false, title: 'T', content: 'orig' }

function setup(initial) {
  const baseVersionRef = { current: 5 }
  return renderHook((props) => useDraftAutosave({ baseVersionRef, ...props }), {
    initialProps: { ...base, ...initial },
  })
}

// 讓排在佇列裡的 promise 跑完
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })

describe('useDraftAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    saveDraft.mockResolvedValue(undefined)
    clearDraft.mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('saves a debounced draft to the server while dirty', async () => {
    const { rerender, result } = setup()
    rerender({ ...base, dirty: true, content: 'edited' })
    expect(saveDraft).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(saveDraft).toHaveBeenCalledWith('abc', { title: 'T', content: 'edited', baseVersion: 5 })
    expect(result.current.syncState).toBe('saved')
  })

  it('only sends the latest state after a burst of typing', async () => {
    const { rerender } = setup()
    rerender({ ...base, dirty: true, content: 'e' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY / 2) })
    rerender({ ...base, dirty: true, content: 'ed' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(saveDraft.mock.calls[0][1].content).toBe('ed')
  })

  it('reports a failed sync and retries', async () => {
    saveDraft.mockRejectedValueOnce(new Error('offline'))
    const { rerender, result } = setup()
    rerender({ ...base, dirty: true, content: 'edited' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(result.current.syncState).toBe('failed')
    act(() => { vi.advanceTimersByTime(RETRY_DELAY) })
    await settle()
    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(result.current.syncState).toBe('saved')
  })

  it('stops retrying a 422 until the title changes', async () => {
    saveDraft.mockRejectedValue({ response: { status: 422 } })
    const { rerender, result } = setup()
    rerender({ ...base, dirty: true, title: 'x'.repeat(501) })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(result.current.syncState).toBe('failed')
    act(() => { vi.advanceTimersByTime(RETRY_DELAY * 3) })
    await settle()
    expect(saveDraft).toHaveBeenCalledTimes(1)
    // Content edits under the same rejected title don't resend either.
    rerender({ ...base, dirty: true, title: 'x'.repeat(501), content: 'more' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(saveDraft).toHaveBeenCalledTimes(1)
    saveDraft.mockResolvedValue(undefined)
    rerender({ ...base, dirty: true, title: 'short', content: 'more' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(result.current.syncState).toBe('saved')
  })

  it('deletes the saved draft once the edits are undone', async () => {
    const { rerender } = setup()
    rerender({ ...base, dirty: true, content: 'edited' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    rerender({ ...base, dirty: false })
    await settle()
    expect(clearDraft).toHaveBeenCalledWith('abc')
  })

  it('does not delete anything when nothing was saved', async () => {
    setup()
    await settle()
    expect(clearDraft).not.toHaveBeenCalled()
  })

  it('saves the pending state when unmounted', async () => {
    const { rerender, unmount } = setup()
    rerender({ ...base, dirty: true, content: 'last' })
    unmount()
    await settle()
    expect(saveDraft).toHaveBeenCalledWith('abc', expect.objectContaining({ content: 'last' }))
  })

  it('hands the pending state to a keepalive request when the tab closes', () => {
    const { rerender } = setup()
    rerender({ ...base, dirty: true, content: 'closing' })
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(saveDraftOnUnload).toHaveBeenCalledWith('abc', expect.objectContaining({ content: 'closing' }))
  })

  it('does nothing while disabled', async () => {
    const { rerender } = setup({ enabled: false })
    rerender({ ...base, enabled: false, dirty: true, content: 'typed' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    await settle()
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('discarding drops the pending save and deletes after any save in flight', async () => {
    let finishSave
    saveDraft.mockImplementation(() => new Promise((r) => { finishSave = r }))
    const order = []
    clearDraft.mockImplementation(async () => { order.push('delete') })
    const { result, rerender, unmount } = setup()
    rerender({ ...base, dirty: true, content: 'first' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY) })
    rerender({ ...base, dirty: true, content: 'second' })
    act(() => { result.current.discardDraft() })
    unmount()
    await settle()
    expect(order).toEqual([])
    finishSave()
    order.push('save done')
    await settle()
    expect(order).toEqual(['save done', 'delete'])
    expect(saveDraft).toHaveBeenCalledTimes(1)
  })

  it('keeps the previous page draft when the route moves to another slug', async () => {
    const { rerender } = setup()
    rerender({ ...base, dirty: true, content: 'on abc' })
    rerender({ ...base, slug: 'def', enabled: false, dirty: true, content: 'on abc' })
    await settle()
    expect(saveDraft).toHaveBeenCalledWith('abc', expect.objectContaining({ content: 'on abc' }))
    expect(saveDraft).not.toHaveBeenCalledWith('def', expect.anything())
  })
})
