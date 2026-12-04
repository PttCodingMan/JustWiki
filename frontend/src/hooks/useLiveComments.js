import { useEffect } from 'react'
import useComments from '../store/useComments'

/**
 * Re-read the page's comments whenever the server says they changed, so
 * other people's comments show up without a reload.
 *
 * The stream is dropped while the tab is hidden: over HTTP/1.1 a browser
 * keeps at most six connections per site, and streams held open by
 * background tabs would leave none for the page in front. "ready" arrives
 * on every (re)connect, so whatever changed meanwhile is read then.
 */
export default function useLiveComments(slug) {
  useEffect(() => {
    if (!slug) return
    let source = null
    const refresh = () => useComments.getState().reload()
    const open = () => {
      if (source) return
      source = new EventSource(`/api/pages/${slug}/comments/events`)
      source.addEventListener('ready', refresh)
      source.addEventListener('changed', refresh)
    }
    const close = () => {
      source?.close()
      source = null
    }
    const follow = () => (document.visibilityState === 'hidden' ? close() : open())
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      close()
    }
  }, [slug])
}
