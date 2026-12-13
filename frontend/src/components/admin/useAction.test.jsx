import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import useAction from './useAction'

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('useAction', () => {
  it('is pending while the action runs and shows the success text it returns', async () => {
    const step = deferred()
    const { result } = renderHook(() => useAction())
    let done
    act(() => { done = result.current.perform(() => step.promise, () => 'failed') })
    expect(result.current.pending).toBe(true)
    await act(async () => { step.resolve('saved'); await done })
    expect(result.current.pending).toBe(false)
    expect(result.current.message).toEqual({ type: 'success', text: 'saved' })
  })

  it('shows the failure text for the error', async () => {
    const { result } = renderHook(() => useAction())
    await act(() => result.current.perform(
      () => Promise.reject(new Error('boom')),
      (err) => `failed: ${err.message}`,
    ))
    expect(result.current.pending).toBe(false)
    expect(result.current.message).toEqual({ type: 'error', text: 'failed: boom' })
  })

  it('shows no message when the failure is shown somewhere else', async () => {
    const { result } = renderHook(() => useAction())
    await act(() => result.current.perform(() => Promise.reject(new Error('boom')), () => null))
    expect(result.current.message).toBeNull()
  })

  it('clears the previous message when the action runs again', async () => {
    const step = deferred()
    const { result } = renderHook(() => useAction())
    await act(() => result.current.perform(() => Promise.resolve('first'), () => 'failed'))
    let done
    act(() => { done = result.current.perform(() => step.promise, () => 'failed') })
    expect(result.current.message).toBeNull()
    await act(async () => { step.resolve('second'); await done })
    expect(result.current.message).toEqual({ type: 'success', text: 'second' })
  })
})
