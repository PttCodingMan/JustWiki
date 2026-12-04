import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

import api from '../api/client'
import useComments from '../store/useComments'
import useLiveComments from './useLiveComments'

const setVisibility = (state) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}
const listCalls = () => api.get.mock.calls.filter(([url]) => url.endsWith('/comments')).length

describe('useLiveComments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    EventSource.instances.length = 0
    setVisibility('visible')
    useComments.setState({ ...useComments.getInitialState(), slug: 'abc', loaded: true })
    api.get.mockResolvedValue({ data: { comments: [], total: 0 } })
  })

  it('follows the page’s comment stream', () => {
    renderHook(() => useLiveComments('abc'))
    expect(EventSource.open().map((s) => s.url)).toEqual(['/api/pages/abc/comments/events'])
  })

  it('re-reads the comments once connected and on every change', async () => {
    renderHook(() => useLiveComments('abc'))
    const [stream] = EventSource.open()
    await act(async () => { stream.emit('ready') })
    expect(api.get).toHaveBeenCalledWith('/pages/abc/comments', { params: { per_page: 200 } })
    await act(async () => { stream.emit('changed') })
    expect(listCalls()).toBe(2)
  })

  it('stops following when the page closes', () => {
    const { unmount } = renderHook(() => useLiveComments('abc'))
    unmount()
    expect(EventSource.open()).toEqual([])
  })

  it('moves to the new page’s stream', () => {
    const { rerender } = renderHook(({ slug }) => useLiveComments(slug), { initialProps: { slug: 'abc' } })
    rerender({ slug: 'xyz' })
    expect(EventSource.open().map((s) => s.url)).toEqual(['/api/pages/xyz/comments/events'])
  })

  it('lets go of the stream while the tab is hidden and picks it up again', () => {
    renderHook(() => useLiveComments('abc'))
    act(() => setVisibility('hidden'))
    expect(EventSource.open()).toEqual([])
    act(() => setVisibility('visible'))
    expect(EventSource.open()).toHaveLength(1)
  })
})
