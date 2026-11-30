import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import useSearch from './useSearch'

// Mock the API client
vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(),
  },
}))

import api from '../api/client'

describe('useSearch Store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    act(() => {
      useSearch.setState({
        results: [],
        total: 0,
        loading: false,
        query: '',
      })
    })
  })

  it('should initialize with default values', () => {
    const { result } = renderHook(() => useSearch())
    expect(result.current.results).toEqual([])
    expect(result.current.total).toBe(0)
    expect(result.current.loading).toBe(false)
    expect(result.current.query).toBe('')
  })

  it('should search successfully', async () => {
    const mockRes = {
      data: {
        results: [{ id: 1, title: 'Result 1' }],
        total: 1
      }
    }
    api.get.mockResolvedValueOnce(mockRes)

    const { result } = renderHook(() => useSearch())
    
    let res
    await act(async () => {
      res = await result.current.search('test')
    })

    expect(api.get).toHaveBeenCalledWith('/search', { params: { q: 'test', page: 1, per_page: 20 } })
    expect(result.current.results).toEqual(mockRes.data.results)
    expect(result.current.total).toBe(1)
    expect(result.current.query).toBe('test')
    expect(res).toEqual(mockRes.data)
  })

  it('should search with tag successfully', async () => {
    const mockRes = { data: { results: [], total: 0 } }
    api.get.mockResolvedValueOnce(mockRes)

    const { result } = renderHook(() => useSearch())
    
    await act(async () => {
      await result.current.search('test', 'tag1')
    })

    expect(api.get).toHaveBeenCalledWith('/search', { params: { q: 'test', page: 1, per_page: 20, tag: 'tag1' } })
  })

  it('should handle search failure', async () => {
    api.get.mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => useSearch())
    
    let res
    await act(async () => {
      res = await result.current.search('test')
    })

    expect(result.current.results).toEqual([])
    expect(result.current.total).toBe(0)
    expect(res).toEqual({ results: [], total: 0 })
  })

  it('should clear search results', () => {
    act(() => {
      useSearch.setState({ results: [{ id: 1 }], total: 1, query: 'test' })
    })

    const { result } = renderHook(() => useSearch())
    
    act(() => {
      result.current.clearSearch()
    })

    expect(result.current.results).toEqual([])
    expect(result.current.total).toBe(0)
    expect(result.current.query).toBe('')
  })

  it('drops a response that lands after a newer search', async () => {
    let first
    api.get
      .mockImplementationOnce(() => new Promise((r) => { first = r }))
      .mockResolvedValueOnce({ data: { results: [{ id: 2, title: 'New' }], total: 1 } })
    const { result } = renderHook(() => useSearch())
    let pending
    act(() => { pending = result.current.search('old') })
    await act(async () => { await result.current.search('new') })
    await act(async () => {
      first({ data: { results: [{ id: 1, title: 'Old' }], total: 1 } })
      await pending
    })
    expect(result.current.results).toEqual([{ id: 2, title: 'New' }])
    expect(result.current.loading).toBe(false)
  })

  it('drops a response (or failure) that lands after clearSearch', async () => {
    let resolve, reject
    api.get
      .mockImplementationOnce(() => new Promise((r) => { resolve = r }))
      .mockImplementationOnce(() => new Promise((_, j) => { reject = j }))
    const { result } = renderHook(() => useSearch())
    let a, b
    act(() => { a = result.current.search('x') })
    act(() => result.current.clearSearch())
    await act(async () => {
      resolve({ data: { results: [{ id: 1 }], total: 1 } })
      await a
    })
    expect(result.current.results).toEqual([])
    expect(result.current.loading).toBe(false)

    act(() => { b = result.current.search('y') })
    act(() => result.current.clearSearch())
    useSearch.setState({ results: [{ id: 9 }], total: 1 })
    await act(async () => {
      reject(new Error('down'))
      await b
    })
    expect(result.current.results).toEqual([{ id: 9 }])
  })
})
