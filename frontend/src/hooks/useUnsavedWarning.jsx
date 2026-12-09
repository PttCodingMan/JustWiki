import { useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import i18n from '../i18n'
import { askConfirm } from '../lib/askConfirm'

// Messages of the editors that currently hold unsaved changes. Lets global UI
// (header "New page" button, keyboard shortcuts, search results, …) that
// navigates via navigate() — not an <a> click — ask before discarding edits.
const activeGuards = new Set()

// Set while a link click the user already confirmed is replayed, so the guard
// lets it through (and a full-page load it triggers isn't asked about again).
let replaying = false
let allowUnload = false

/** Ask, in JustWiki's dialog, whether to drop unsaved edits. Resolves to a boolean. */
export function askDiscard(message) {
  return askConfirm({
    title: i18n.t('confirm.leaveTitle'),
    message,
    confirmLabel: i18n.t('confirm.leave'),
    cancelLabel: i18n.t('confirm.stay'),
    variant: 'danger',
  })
}

/**
 * Warn before losing unsaved edits.
 *
 * Two layers, because the app uses <BrowserRouter> (not a data router), so
 * React Router's useBlocker is unavailable:
 *   1. `beforeunload` — covers full-page unloads (refresh, tab close, typing a
 *      new URL, external links).
 *   2. A capture-phase click guard on in-app <a> navigation — covers SPA
 *      links (sidebar tree, wikilinks, the nav logo, bookmarks). Firing in the
 *      capture phase on `document` lets us preventDefault + stopPropagation
 *      before React Router's <Link> onClick runs, so a cancelled confirm keeps
 *      the user on the page.
 *
 * Button-driven navigations aren't <a> clicks. Inside the editor component
 * (e.g. a Cancel button) guard them with confirmDiscard(); anywhere else
 * (header, shortcuts, search modal, …) use useGuardedNavigate(), which asks
 * whenever any mounted editor registered here is dirty.
 *
 * @param {boolean} isDirty  whether there are unsaved changes
 * @param {string}  message  confirmation prompt shown before discarding
 */
export default function useUnsavedWarning(isDirty, message) {
  useEffect(() => {
    if (!isDirty) return

    const guard = { message }
    activeGuards.add(guard)

    const onBeforeUnload = (e) => {
      // Closing the tab or reloading can only be asked about by the browser's
      // own box; that one stays native.
      if (allowUnload) return
      e.preventDefault()
      e.returnValue = ''
    }

    const onClickCapture = (e) => {
      if (replaying) return
      // Let modified clicks (new tab/window), non-left buttons, and already
      // handled events through untouched.
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return
      }
      // Ignore clicks inside the editor (contenteditable): links there don't
      // navigate via the router — clicking one just places the cursor — so a
      // confirm there would be a false positive.
      if (e.target.closest?.('[contenteditable="true"], [contenteditable=""]')) {
        return
      }
      const anchor = e.target.closest?.('a[href]')
      if (!anchor) return
      const targetAttr = anchor.getAttribute('target')
      if ((targetAttr && targetAttr !== '_self') || anchor.hasAttribute('download')) {
        return
      }
      const href = anchor.getAttribute('href')
      if (!href || href.startsWith('#')) return

      let url
      try {
        url = new URL(anchor.href, window.location.href)
      } catch {
        return
      }
      // External links unload the page → beforeunload handles those.
      if (url.origin !== window.location.origin) return
      // No navigation if it points at the current location.
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return
      }
      // Hold the click, ask, and replay it on "leave" — the same link, so
      // React Router (or a full load) handles it exactly as before.
      e.preventDefault()
      e.stopPropagation()
      askDiscard(message).then((ok) => {
        if (!ok || !anchor.isConnected) return
        replaying = true
        allowUnload = true
        try {
          anchor.click()
        } finally {
          replaying = false
          // A same-origin non-SPA link unloads the page a moment later.
          setTimeout(() => { allowUnload = false }, 1000)
        }
      })
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      activeGuards.delete(guard)
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [isDirty, message])
}

/**
 * Confirm for button-driven navigation (Cancel, etc.). Resolves to true if
 * it's safe to proceed (not dirty, or the user chose to leave).
 */
export async function confirmDiscard(isDirty, message) {
  return !isDirty || askDiscard(message)
}

/**
 * Confirm leaving while any editor has unsaved changes. Resolves to true if
 * it's safe to proceed (nothing dirty, or the user chose to leave).
 */
export async function confirmLeave() {
  if (activeGuards.size === 0) return true
  const last = [...activeGuards].pop()
  return askDiscard(last.message)
}

function isCurrentLocation(to) {
  if (typeof to !== 'string') return false
  try {
    const url = new URL(to, window.location.href)
    return url.pathname === window.location.pathname && url.search === window.location.search
  } catch {
    return false
  }
}

/**
 * navigate() that asks before discarding unsaved edits. Use it for
 * programmatic navigation outside the editor page itself. A target equal to
 * the current location is passed through without asking — the editor stays
 * mounted, so nothing is lost. Resolves to whether navigation happened.
 */
export function useGuardedNavigate() {
  const navigate = useNavigate()
  return useCallback(
    (to, ...rest) => {
      // Nothing to lose: navigate right away, without waiting a tick.
      if (isCurrentLocation(to) || activeGuards.size === 0) {
        navigate(to, ...rest)
        return Promise.resolve(true)
      }
      return confirmLeave().then((ok) => {
        if (ok) navigate(to, ...rest)
        return ok
      })
    },
    [navigate]
  )
}
