import { useCallback, useEffect, useRef, useState } from 'react'
import { clearDraft, saveDraft, saveDraftOnUnload } from '../lib/drafts'

export const AUTOSAVE_DELAY = 1000
export const RETRY_DELAY = 5000

/**
 * Mirror unsaved editor state into the user's server draft (lib/drafts.js).
 *
 * While `dirty`, the latest state is saved after a short debounce; a failed
 * save is retried, and `syncState` ('idle' | 'saving' | 'saved' | 'failed')
 * tells the editor whether the draft is safe on the server. The pending state
 * is saved on unmount, and handed to a keepalive request on `pagehide` so a
 * closing tab still gets it out. Becoming clean deletes a draft this editor
 * saved. Pass `enabled: false` to pause (e.g. while the user decides whether
 * to restore an existing draft, so it isn't overwritten first).
 *
 * Requests run one at a time in order, so a delete never overtakes a save
 * still in flight.
 *
 * `discardDraft()`: call it right before a successful save or a confirmed
 * cancel navigates away; the component unmounts before the "now clean"
 * effect could run, and the unmount save would otherwise write it back.
 */
export default function useDraftAutosave({ slug, enabled, dirty, title, content, baseVersionRef }) {
  const [syncState, setSyncState] = useState('idle')
  const pendingRef = useRef(null)
  const savedSlugsRef = useRef(new Set())
  const queueRef = useRef(Promise.resolve())
  const retryRef = useRef(null)
  const mountedRef = useRef(false)
  const flushRef = useRef(null)
  // Title the server rejected as invalid (422); not resent until it changes.
  const rejectedTitleRef = useRef(null)

  const report = useCallback((state) => {
    if (mountedRef.current) setSyncState(state)
  }, [])

  const enqueue = useCallback((task) => {
    const run = queueRef.current.then(task)
    queueRef.current = run.catch(() => {})
    return run
  }, [])

  const flush = useCallback(() => {
    const pending = pendingRef.current
    if (!pending) return
    pendingRef.current = null
    clearTimeout(retryRef.current)
    enqueue(() => {
      report('saving')
      return saveDraft(pending.slug, pending.data)
    }).then(
      () => {
        savedSlugsRef.current.add(pending.slug)
        if (!pendingRef.current) report('saved')
      },
      (err) => {
        if (err?.response?.status === 422) {
          // Validation failure won't fix itself: stop retrying until the title changes.
          rejectedTitleRef.current = pending.data.title
          if (pendingRef.current?.data.title === pending.data.title) pendingRef.current = null
          report('failed')
          return
        }
        // 期間又有新的編輯就以新的為準，否則留著這份等重試
        if (!pendingRef.current) pendingRef.current = pending
        report('failed')
        if (mountedRef.current) retryRef.current = setTimeout(() => flushRef.current(), RETRY_DELAY)
      },
    )
  }, [enqueue, report])

  useEffect(() => {
    flushRef.current = flush
  }, [flush])

  useEffect(() => {
    if (!enabled || !slug) {
      // E.g. the route moved to another page while this one had a pending
      // save (PageEdit stays mounted across slugs): save it under its own
      // slug now rather than dropping it with the cleared timer.
      flush()
      return
    }
    if (!dirty) {
      pendingRef.current = null
      clearTimeout(retryRef.current)
      if (savedSlugsRef.current.delete(slug)) enqueue(() => clearDraft(slug)).catch(() => {})
      return
    }
    if (rejectedTitleRef.current === title) {
      pendingRef.current = null
      return
    }
    pendingRef.current = { slug, data: { title, content, baseVersion: baseVersionRef.current } }
    const id = setTimeout(flush, AUTOSAVE_DELAY)
    return () => clearTimeout(id)
  }, [enabled, dirty, slug, title, content, baseVersionRef, flush, enqueue])

  useEffect(() => {
    mountedRef.current = true
    const onPageHide = () => {
      const pending = pendingRef.current
      if (!pending) return
      pendingRef.current = null
      saveDraftOnUnload(pending.slug, pending.data)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      mountedRef.current = false
      clearTimeout(retryRef.current)
      flush()
    }
  }, [flush])

  const discardDraft = useCallback(() => {
    pendingRef.current = null
    clearTimeout(retryRef.current)
    savedSlugsRef.current.delete(slug)
    return enqueue(() => clearDraft(slug)).catch(() => {})
  }, [slug, enqueue])

  return { discardDraft, syncState }
}
