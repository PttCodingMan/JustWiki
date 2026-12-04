import { create } from 'zustand'
import api from '../api/client'

// One page's discussion, shared by the comment list and the page body so a
// click on a quoted passage can open its thread and the other way round.

/** Threads in order: each first comment with its replies. */
export function groupThreads(comments) {
  const threads = []
  const byId = new Map()
  for (const comment of comments) {
    if (comment.parent_id == null) {
      const thread = { root: comment, replies: [] }
      byId.set(comment.id, thread)
      threads.push(thread)
    }
  }
  for (const comment of comments) {
    if (comment.parent_id != null) byId.get(comment.parent_id)?.replies.push(comment)
  }
  return threads
}

// Lists can be requested back to back (a change announced while one is
// loading); only the latest request's answer may land.
let latestLoad = 0

const useComments = create((set, get) => ({
  slug: null,
  comments: [],
  total: 0,
  loaded: false,
  // Thread ids whose quote was found in the rendered page.
  placed: [],
  // { id, target: 'thread' | 'quote' }; a new object per request so asking
  // twice for the same thread scrolls to it twice.
  focusRequest: null,

  load: async (slug) => {
    if (get().slug !== slug) set({ slug, comments: [], total: 0, loaded: false, placed: [], focusRequest: null })
    const request = ++latestLoad
    try {
      // Threads need their replies, so fetch the page's whole discussion.
      const res = await api.get(`/pages/${slug}/comments`, { params: { per_page: 200 } })
      if (request !== latestLoad) return
      set({ comments: res.data?.comments || [], total: res.data?.total || 0, loaded: true })
    } catch {
      if (request === latestLoad) set({ loaded: true })
    }
  },

  reload: () => get().load(get().slug),

  post: async (payload) => {
    const res = await api.post(`/pages/${get().slug}/comments`, payload)
    await get().reload()
    return res.data
  },

  update: async (id, content) => {
    await api.put(`/pages/${get().slug}/comments/${id}`, { content })
    await get().reload()
  },

  remove: async (id) => {
    await api.delete(`/pages/${get().slug}/comments/${id}`)
    await get().reload()
  },

  setResolved: async (id, resolved) => {
    const url = `/pages/${get().slug}/comments/${id}/resolve`
    await (resolved ? api.post(url) : api.delete(url))
    await get().reload()
  },

  setPlaced: (placed) => set({ placed }),

  focus: (id, target) => set({ focusRequest: { id, target } }),
}))

export default useComments
