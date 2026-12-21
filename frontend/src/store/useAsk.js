import { create } from 'zustand'
import api from '../api/client'
import { AskHttpError, askStream } from '../lib/askStream'

// Kept in a store, not in the page: following a source to its page and
// coming back must find the questions and answers still there.

// The server takes at most 20 earlier turns and trims further itself.
const HISTORY_EXCHANGES = 10

let nextId = 1
let controller = null

function httpError(status) {
  if (status === 429) return 'rate_limited'
  if (status === 401 || status === 404) return 'not_allowed'
  return 'failed'
}

const useAsk = create((set, get) => {
  const patch = (id, change) =>
    set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, ...change(e) } : e)) }))

  const run = async (id, question, history) => {
    controller = new AbortController()
    set({ writing: true })
    let finished = false
    try {
      for await (const { event, data } of askStream({ question, history, signal: controller.signal })) {
        if (event === 'delta') patch(id, (e) => ({ text: e.text + data.text }))
        else if (event === 'sources') patch(id, () => ({ sources: data.sources, cited: data.cited }))
        else if (event === 'done') {
          finished = true
          patch(id, () => ({ state: 'done', refused: data.refused }))
        } else if (event === 'error') {
          finished = true
          patch(id, () => ({ state: 'error', error: data.code }))
          // The model may be gone, or still loading: let the page say so.
          get().fetchStatus()
        }
      }
      if (!finished) patch(id, () => ({ state: 'error', error: 'failed' }))
    } catch (err) {
      if (err?.name === 'AbortError') patch(id, () => ({ state: 'stopped' }))
      else patch(id, () => ({ state: 'error', error: err instanceof AskHttpError ? httpError(err.status) : 'failed' }))
    } finally {
      controller = null
      set({ writing: false })
    }
  }

  const historyBefore = (id) =>
    get().entries
      .filter((e) => e.id < id && e.state === 'done' && !e.refused)
      .slice(-HISTORY_EXCHANGES)
      .flatMap((e) => [
        { role: 'user', content: e.question },
        { role: 'assistant', content: e.text },
      ])

  return {
    // enabled: the Ask page is offered to this visitor at all.
    // available: the model server answers right now.
    status: { loaded: false, enabled: false, available: false, start_hint: '' },
    // {id, question, text, sources, cited, state: writing|done|stopped|error, refused, error}
    entries: [],
    writing: false,

    fetchStatus: async () => {
      try {
        const res = await api.get('/ask/status')
        set({ status: { loaded: true, ...res.data } })
      } catch {
        set({ status: { loaded: true, enabled: false, available: false, start_hint: '' } })
      }
    },

    ask: async (raw) => {
      const question = raw.trim()
      if (!question || get().writing) return
      const id = nextId++
      set((s) => ({
        entries: [...s.entries, { id, question, text: '', sources: null, cited: true, state: 'writing', refused: false, error: null }],
      }))
      await run(id, question, historyBefore(id))
    },

    retry: async (id) => {
      const entry = get().entries.find((e) => e.id === id)
      if (!entry || get().writing) return
      patch(id, () => ({ text: '', sources: null, cited: true, state: 'writing', refused: false, error: null }))
      await run(id, entry.question, historyBefore(id))
    },

    stop: () => controller?.abort(),

    clear: () => {
      controller?.abort()
      set({ entries: [] })
    },
  }
})

export default useAsk
