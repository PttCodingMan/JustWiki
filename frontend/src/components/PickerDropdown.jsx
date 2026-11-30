import { useRef, useState } from 'react'
import useDismiss from '../hooks/useDismiss'

/**
 * Compact dropdown used in mindmap headers. `options` is a list of
 * `{ id, label }`; `renderIcon(id, inList)` draws each option's swatch.
 */
export default function PickerDropdown({ label, value, options, onChange, renderIcon, menuWidth = 'min-w-[180px]' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useDismiss(ref, open, () => setOpen(false))
  const current = options.find((o) => o.id === value) || options[0]

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 px-2 py-1 text-xs rounded-lg border border-border bg-surface hover:bg-surface-hover text-text-secondary"
        title={label}
        aria-label={label}
      >
        {renderIcon(current.id, false)}
        <span>{current.label}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M2 4l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className={`absolute right-0 top-full mt-1 z-20 bg-surface border border-border rounded-xl shadow-lg p-1.5 ${menuWidth}`}>
          <div className="text-xs font-semibold text-text-secondary px-2 py-1">{label}</div>
          {options.map(({ id, label: optionLabel }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id)
                setOpen(false)
              }}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm text-left transition-colors ${
                current.id === id ? 'bg-surface-hover text-text font-medium' : 'text-text-secondary hover:bg-surface-hover'
              }`}
            >
              {renderIcon(id, true)}
              <span className="flex-1">{optionLabel}</span>
              {current.id === id && <span className="text-primary text-xs">&#10003;</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
