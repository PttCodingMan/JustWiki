import { create } from 'zustand'
import api from '../api/client'

// Bumped by every search() and clearSearch(); a response only lands if no
// newer search or clear happened while it was in flight, so out-of-order
// responses (fast typing, or a reply arriving after the modal was closed and
// reopened) can't overwrite fresher state.
let latestRequest = 0

const useSearch = create((set) => ({
  results: [],
  total: 0,
  loading: false,
  query: '',

  search: async (q, tag = null, page = 1) => {
    const request = ++latestRequest
    set({ loading: true, query: q })
    try {
      const params = { q, page, per_page: 20 }
      if (tag) params.tag = tag
      const res = await api.get('/search', { params })
      if (request === latestRequest) {
        set({ results: res.data.results, total: res.data.total, loading: false })
      }
      return res.data
    } catch {
      if (request === latestRequest) set({ results: [], total: 0, loading: false })
      return { results: [], total: 0 }
    }
  },

  clearSearch: () => {
    latestRequest++
    set({ results: [], total: 0, query: '', loading: false })
  },
}))

export default useSearch
