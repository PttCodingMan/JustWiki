import { useEffect, useEffectEvent } from 'react'

/**
 * While `open`, call `onClose` on a mousedown outside `ref`'s element or on
 * Escape — the usual behaviour for dropdowns and popover menus.
 */
export default function useDismiss(ref, open, onClose) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    if (!open) return
    const onMouseDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) close()
    }
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ref, open])
}
