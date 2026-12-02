import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import { HEARTBEAT_MS, POLL_MS, useEditingHeartbeat, usePageEditors } from './usePresence'

const alice = { id: 2, username: 'alice', display_name: 'Alice', since: '2026-12-02T03:00:00+00:00' }
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

describe('useEditingHeartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    api.post.mockResolvedValue({ data: { editors: [alice] } })
    api.delete.mockResolvedValue({ data: {} })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve()))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('announces editing at once and on every heartbeat, returning the others', async () => {
    const { result } = renderHook(() => useEditingHeartbeat('abc', true))
    await settle()
    expect(api.post).toHaveBeenCalledWith('/pages/abc/editing')
    expect(result.current).toEqual([alice])
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS) })
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it('says goodbye when the editor closes', () => {
    const { unmount } = renderHook(() => useEditingHeartbeat('abc', true))
    unmount()
    expect(api.delete).toHaveBeenCalledWith('/pages/abc/editing')
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS) })
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('says goodbye with a keepalive request when the tab closes', () => {
    renderHook(() => useEditingHeartbeat('abc', true))
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(fetch).toHaveBeenCalledWith('/api/pages/abc/editing', expect.objectContaining({ method: 'DELETE', keepalive: true }))
  })

  it('stays quiet while disabled', () => {
    renderHook(() => useEditingHeartbeat('abc', false))
    expect(api.post).not.toHaveBeenCalled()
  })

  it("does not show the previous page's editors after moving to another page", async () => {
    const { result, rerender } = renderHook(({ slug }) => useEditingHeartbeat(slug, true), { initialProps: { slug: 'abc' } })
    await settle()
    api.post.mockReturnValue(new Promise(() => {}))
    rerender({ slug: 'def' })
    expect(result.current).toEqual([])
  })
})

describe('usePageEditors', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    api.get.mockResolvedValue({ data: { editors: [alice] } })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('checks who is editing at once and then periodically', async () => {
    const { result } = renderHook(() => usePageEditors('abc', true))
    await settle()
    expect(api.get).toHaveBeenCalledWith('/pages/abc/editors')
    expect(result.current).toEqual([alice])
    act(() => { vi.advanceTimersByTime(POLL_MS) })
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('skips checks while the tab is hidden and catches up when it shows', async () => {
    renderHook(() => usePageEditors('abc', true))
    await settle()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { vi.advanceTimersByTime(POLL_MS) })
    expect(api.get).toHaveBeenCalledTimes(1)
    visibility.mockReturnValue('visible')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('does not check while disabled', () => {
    renderHook(() => usePageEditors('abc', false))
    expect(api.get).not.toHaveBeenCalled()
  })

  it('treats a failed check as nobody editing', async () => {
    api.get.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => usePageEditors('abc', true))
    await settle()
    expect(result.current).toEqual([])
  })
})
