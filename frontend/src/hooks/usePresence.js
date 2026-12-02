import { useCallback, useEffect, useState } from 'react'
import api from '../api/client'

// Must stay under the server's TTL (services/page_presence.py).
export const HEARTBEAT_MS = 20 * 1000
export const POLL_MS = 30 * 1000

const NOBODY = []

/** Editors keyed by slug, so a page never shows the previous page's list. */
function useEditorsFor(slug) {
  const [state, setState] = useState({ slug: null, editors: NOBODY })
  const editors = state.slug === slug ? state.editors : NOBODY
  const setEditors = useCallback((list) => setState({ slug, editors: list }), [slug])
  return [editors, setEditors]
}

/**
 * Tell the server this user is editing `slug`, every HEARTBEAT_MS while
 * mounted, and say goodbye on close. Returns the other people editing it.
 */
export function useEditingHeartbeat(slug, enabled) {
  const [editors, setEditors] = useEditorsFor(slug)

  useEffect(() => {
    if (!enabled || !slug) return
    let active = true
    const beat = () => {
      api.post(`/pages/${slug}/editing`)
        .then((res) => { if (active) setEditors(res.data?.editors || NOBODY) })
        .catch(() => {})
    }
    // An axios request is cancelled with a closing tab; keepalive is not.
    const leaveOnUnload = () => {
      fetch(`/api/pages/${slug}/editing`, { method: 'DELETE', keepalive: true, credentials: 'same-origin' })
        .catch(() => {})
    }
    beat()
    const id = setInterval(beat, HEARTBEAT_MS)
    window.addEventListener('pagehide', leaveOnUnload)
    return () => {
      active = false
      clearInterval(id)
      window.removeEventListener('pagehide', leaveOnUnload)
      api.delete(`/pages/${slug}/editing`).catch(() => {})
    }
  }, [slug, enabled, setEditors])

  return editors
}

/** Who else is editing `slug`, checked every POLL_MS while the tab is visible. */
export function usePageEditors(slug, enabled) {
  const [editors, setEditors] = useEditorsFor(slug)

  useEffect(() => {
    if (!enabled || !slug) return
    let active = true
    const check = () => {
      if (document.visibilityState === 'hidden') return
      api.get(`/pages/${slug}/editors`)
        .then((res) => { if (active) setEditors(res.data?.editors || NOBODY) })
        .catch(() => { if (active) setEditors(NOBODY) })
    }
    check()
    const id = setInterval(check, POLL_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      active = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [slug, enabled, setEditors])

  return editors
}
