import { useEffect } from 'react'

/**
 * Centered modal shell. With `onClose`, Escape and a mousedown on the
 * backdrop dismiss it; without, it only closes through its own controls.
 * Extra props (aria-*, etc.) go on the dialog element.
 */
export default function Modal({ open = true, onClose, className = 'max-w-sm overflow-hidden', children, ...rest }) {
  useEffect(() => {
    if (!open || !onClose) return
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 bg-[color-mix(in_oklab,var(--color-text)_25%,transparent)] backdrop-blur-[3px] z-[100] flex items-center justify-center p-4 animate-fade"
      onMouseDown={(e) => { if (onClose && e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal="true"
      {...rest}
    >
      <div className={`bg-surface rounded-2xl shadow-2xl ring-1 ring-hairline w-full animate-pop ${className}`}>
        {children}
      </div>
    </div>
  )
}
