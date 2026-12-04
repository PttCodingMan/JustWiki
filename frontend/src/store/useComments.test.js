import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import useComments, { groupThreads } from './useComments'

const T = '2026-01-01T10:00:00Z'
const c = (id, extra = {}) => ({ id, parent_id: null, anchor: null, resolved_at: null, created_at: T, content: `c${id}`, ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  useComments.setState(useComments.getInitialState())
})

describe('groupThreads', () => {
  it('puts replies under their thread in order', () => {
    const threads = groupThreads([c(1), c(2, { parent_id: 1 }), c(3), c(4, { parent_id: 1 })])
    expect(threads.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([[1, [2, 4]], [3, []]])
  })

  it('drops replies whose thread is not in the list', () => {
    expect(groupThreads([c(2, { parent_id: 99 })])).toEqual([])
  })
})

describe('useComments', () => {
  it('loads a page’s comments', async () => {
    api.get.mockResolvedValue({ data: { comments: [c(1)], total: 1 } })
    await useComments.getState().load('pg')
    expect(api.get).toHaveBeenCalledWith('/pages/pg/comments', { params: { per_page: 200 } })
    expect(useComments.getState()).toMatchObject({ slug: 'pg', total: 1, loaded: true })
  })

  it('ignores a response for a page the reader already left', async () => {
    let resolveFirst
    api.get
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r }))
      .mockResolvedValueOnce({ data: { comments: [c(2)], total: 1 } })
    const first = useComments.getState().load('a')
    await useComments.getState().load('b')
    resolveFirst({ data: { comments: [c(1)], total: 1 } })
    await first
    expect(useComments.getState().comments.map((x) => x.id)).toEqual([2])
  })

  it('keeps the newest list when an older request answers last', async () => {
    let resolveOlder
    api.get
      .mockReturnValueOnce(new Promise((r) => { resolveOlder = r }))
      .mockResolvedValueOnce({ data: { comments: [c(1), c(2)], total: 2 } })
    const older = useComments.getState().load('pg')
    await useComments.getState().reload()
    resolveOlder({ data: { comments: [c(1)], total: 1 } })
    await older
    expect(useComments.getState()).toMatchObject({ total: 2 })
  })

  it('posts an inline comment and reloads', async () => {
    api.get.mockResolvedValue({ data: { comments: [], total: 0 } })
    api.post.mockResolvedValue({ data: c(5) })
    await useComments.getState().load('pg')
    const anchor = { quote: 'q', prefix: '', suffix: '' }
    await useComments.getState().post({ content: 'hi', anchor })
    expect(api.post).toHaveBeenCalledWith('/pages/pg/comments', { content: 'hi', anchor })
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('resolves and reopens a thread', async () => {
    api.get.mockResolvedValue({ data: { comments: [], total: 0 } })
    await useComments.getState().load('pg')
    await useComments.getState().setResolved(3, true)
    expect(api.post).toHaveBeenCalledWith('/pages/pg/comments/3/resolve')
    await useComments.getState().setResolved(3, false)
    expect(api.delete).toHaveBeenCalledWith('/pages/pg/comments/3/resolve')
  })

  it('asks for focus with a fresh request each time', () => {
    useComments.getState().focus(7, 'thread')
    const first = useComments.getState().focusRequest
    useComments.getState().focus(7, 'thread')
    expect(useComments.getState().focusRequest).toMatchObject({ id: 7, target: 'thread' })
    expect(useComments.getState().focusRequest).not.toBe(first)
  })
})
