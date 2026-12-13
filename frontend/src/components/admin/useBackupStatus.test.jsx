import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import useBackupStatus from './useBackupStatus'

afterEach(() => vi.restoreAllMocks())

describe('useBackupStatus', () => {
  it('loads the status and stamps the time it arrived', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const { result } = renderHook(() => useBackupStatus(() => Promise.resolve({ running: false })))
    await waitFor(() => expect(result.current.status).toEqual({ running: false }))
    expect(result.current.now).toBe(1000)
    expect(result.current.error).toBeNull()
  })

  it('has no status before the first load finishes', () => {
    const { result } = renderHook(() => useBackupStatus(() => new Promise(() => {})))
    expect(result.current.status).toBeNull()
  })

  it('replaces the status and restamps the time when set', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const { result } = renderHook(() => useBackupStatus(() => Promise.resolve([1, 2])))
    await waitFor(() => expect(result.current.status).toEqual([1, 2]))
    now.mockReturnValue(2000)
    act(() => result.current.setStatus((prev) => [...prev, 3]))
    expect(result.current.status).toEqual([1, 2, 3])
    expect(result.current.now).toBe(2000)
    now.mockReturnValue(3000)
    act(() => result.current.setStatus(['fresh']))
    expect(result.current.status).toEqual(['fresh'])
    expect(result.current.now).toBe(3000)
  })

  it('reports a failed load as the error', async () => {
    const { result } = renderHook(() => useBackupStatus(() => Promise.reject(new Error('down'))))
    await waitFor(() => expect(result.current.error?.message).toBe('down'))
    expect(result.current.status).toBeNull()
  })

  it('reloads on demand and keeps the status until the new one arrives', async () => {
    const load = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second')
    const { result } = renderHook(() => useBackupStatus(load))
    await waitFor(() => expect(result.current.status).toBe('first'))
    let reloading
    act(() => { reloading = result.current.reload() })
    expect(result.current.status).toBe('first')
    await act(() => reloading)
    expect(result.current.status).toBe('second')
  })
})
