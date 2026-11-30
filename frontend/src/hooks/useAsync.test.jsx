import { describe, it, expect, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import useAsync from './useAsync'

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('useAsync', () => {
  it('loads on mount and exposes data', async () => {
    const { result } = renderHook(() => useAsync(() => Promise.resolve(42)))
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data).toBe(42)
    expect(result.current.error).toBeNull()
  })

  it('records errors and keeps the previous data on a failed reload', async () => {
    const fn = vi.fn().mockResolvedValueOnce('a').mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useAsync(fn))
    await waitFor(() => expect(result.current.data).toBe('a'))
    await act(() => result.current.reload())
    expect(result.current.error.message).toBe('boom')
    expect(result.current.data).toBe('a')
  })

  it('does not run while skipped, but reload still works', async () => {
    const fn = vi.fn().mockResolvedValue('x')
    const { result } = renderHook(() => useAsync(fn, [], { skip: true }))
    expect(result.current.loading).toBe(false)
    expect(fn).not.toHaveBeenCalled()
    await act(() => result.current.reload())
    expect(result.current.data).toBe('x')
  })

  it('resets data when deps change and drops superseded responses', async () => {
    const calls = { a: deferred(), b: deferred() }
    const { result, rerender } = renderHook(({ key }) => useAsync(() => calls[key].promise, [key]), {
      initialProps: { key: 'a' },
    })
    rerender({ key: 'b' })
    await act(async () => { calls.b.resolve('B') })
    await act(async () => { calls.a.resolve('A') })
    expect(result.current.data).toBe('B')

    calls.a = deferred()
    rerender({ key: 'a' })
    expect(result.current.data).toBeUndefined()
    expect(result.current.loading).toBe(true)
  })

  it('ignores a response that lands after unmount', async () => {
    const d = deferred()
    const { result, unmount } = renderHook(() => useAsync(() => d.promise))
    unmount()
    await act(async () => { d.resolve('late') })
    expect(result.current.data).toBeUndefined()
  })

  it('setData edits the current value', async () => {
    const { result } = renderHook(() => useAsync(() => Promise.resolve([1, 2, 3])))
    await waitFor(() => expect(result.current.data).toEqual([1, 2, 3]))
    act(() => result.current.setData((xs) => xs.filter((x) => x !== 2)))
    expect(result.current.data).toEqual([1, 3])
  })
})
