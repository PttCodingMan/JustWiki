import React, { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useGuardedNavigate } from './useUnsavedWarning'
import useAuth from '../store/useAuth'
import usePages from '../store/usePages'
import { isGuidePage } from '../lib/pageTree'
import { readReadingAnchor } from '../lib/scrollPosition'
import { handOffShownPage } from '../lib/pageHandoff'
import { openEditor } from '../lib/editorEntry'

export default function KeyboardShortcuts({ onOpenSearch }) {
  const navigate = useGuardedNavigate()
  const location = useLocation()
  const { user } = useAuth()

  useEffect(() => {
    const handler = (e) => {
      // Always require a bare Ctrl/Cmd — Ctrl+Shift+N etc. are reserved for
      // the browser and accidentally grabbing them is a usability regression.
      const plainCtrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
      if (!plainCtrl) return

      // Let the editor keep focus: Milkdown/ProseMirror needs Ctrl+E for
      // emphasis in some locales, and generally a shortcut shouldn't yank
      // the user out of an input they're actively typing into.
      const target = e.target
      const inEditor =
        target?.isContentEditable ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA'

      // Ctrl+K — open search modal (works even from inside an input). In the
      // page editor it inserts a link instead, as in most writing tools.
      if (e.key === 'k') {
        if (target?.closest?.('.ProseMirror')) return
        e.preventDefault()
        onOpenSearch?.()
        return
      }

      if (inEditor) return

      // Ctrl+N — new page (viewers can't create pages)
      if (e.key === 'n') {
        if (user?.role === 'viewer') return
        e.preventDefault()
        navigate('/new')
        return
      }

      // Ctrl+E — toggle edit/view
      if (e.key === 'e') {
        e.preventDefault()
        const match = location.pathname.match(/^\/page\/([^/]+)/)
        if (match) {
          const slug = match[1]
          const state = () => ({ scrollAnchor: readReadingAnchor(), handoff: handOffShownPage(slug) })
          if (location.pathname.endsWith('/edit')) {
            navigate(`/page/${slug}`, { state: state() })
          } else if (!openEditor() && !isGuidePage(usePages.getState().tree, slug)) {
            // 檢視頁還沒載入好、沒登記開啟動作時，直接換頁
            navigate(`/page/${slug}/edit`, { state: state() })
          }
        }
        return
      }
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [navigate, location, onOpenSearch, user?.role])

  return null
}
