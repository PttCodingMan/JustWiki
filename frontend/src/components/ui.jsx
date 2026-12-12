import { useTranslation } from 'react-i18next'
import { TD } from '../lib/ui'

/** A settings section on the page: a rule, a title row with optional actions, an intro. */
export function Card({ title, actions, intro, children }) {
  return (
    <section className="sheet">
      <div className={`flex items-center justify-between gap-3 flex-wrap ${intro ? 'mb-1' : 'mb-4'}`}>
        <h2 className="section-title">{title}</h2>
        {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
      </div>
      {intro && <p className="text-sm text-text-secondary mb-4">{intro}</p>}
      {children}
    </section>
  )
}

/** Pill-style tab buttons: `items` is a list of `[value, label]`. */
export function Tabs({ items, value, onChange }) {
  return items.map(([key, label]) => (
    <button
      key={key}
      type="button"
      onClick={() => onChange(key)}
      className={`px-3 py-1.5 rounded-lg text-sm transition ${
        value === key
          ? 'bg-primary text-primary-text'
          : 'bg-surface-hover border border-border text-text hover:bg-surface-active'
      }`}
    >
      {label}
    </button>
  ))
}

/** Scrollable table whose last column (actions) is right-aligned. */
export function DataTable({ cols, children }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            {cols.map((c, i) => (
              <th key={i} className={`${i === cols.length - 1 ? 'text-right' : 'text-left'} ${TD} text-text-secondary font-medium`}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** Row or header checkbox; `indeterminate` shows the "some selected" dash. */
export function SelectBox({ indeterminate = false, ...props }) {
  return (
    <input
      type="checkbox"
      ref={(el) => { if (el) el.indeterminate = indeterminate }}
      className="size-4 align-middle cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
      {...props}
    />
  )
}

/**
 * Header row of a selectable list: `children` while nothing is selected, then
 * the selected count, a clear button and the bulk `actions` in their place.
 */
export function SelectionBar({ count, onClear, busy, actions, className = '', children }) {
  const { t } = useTranslation()
  return (
    <div className={`flex items-center justify-between gap-3 flex-wrap min-h-9 ${className}`}>
      {count > 0 ? <>
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-text tabular-nums">{t('selection.count', { count })}</span>
          <button
            type="button"
            onClick={onClear}
            disabled={busy}
            className="text-sm text-text-secondary hover:text-text hover:underline disabled:opacity-50 disabled:no-underline"
          >
            {t('selection.clear')}
          </button>
        </div>
        <div className="flex items-center gap-2">{actions}</div>
      </> : children}
    </div>
  )
}

/** What a bulk action left undone: `failures` is `[{ key, name, reason }]`. */
export function BulkFailures({ title, failures }) {
  if (failures.length === 0) return null
  return (
    <Notice className="mb-4 px-3 py-2">
      <p className="font-medium">{title}</p>
      <ul className="mt-1 list-disc pl-5 space-y-0.5">
        {failures.map(({ key, name, reason }) => <li key={key}>{name} — {reason}</li>)}
      </ul>
    </Notice>
  )
}

/** Green / red status pill. */
export function Badge({ ok, children }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full ${ok ? 'bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
      {children}
    </span>
  )
}

/** Success / error banner. */
export function Notice({ type = 'error', className = 'mt-4 p-3', children }) {
  const tone = type === 'success'
    ? 'bg-green-500/10 text-green-700 dark:text-green-300 border border-green-500/25'
    : 'bg-red-500/10 text-red-600 dark:text-red-300 border border-red-500/25'
  return <div className={`${className} rounded-lg text-sm ${tone}`}>{children}</div>
}

/** Label + control + optional hint. */
export function Field({ label, hint, children }) {
  return (
    <div>
      <label className="block text-sm font-medium text-text mb-1">{label}</label>
      {children}
      {hint && <p className="text-xs text-text-secondary mt-1">{hint}</p>}
    </div>
  )
}

/** "Display Name (username)", or just the username. */
export function PersonName({ person: p }) {
  return <>
    {p.display_name || p.username}
    {p.display_name && <span className="text-text-secondary"> ({p.username})</span>}
  </>
}

export function RoleOptions() {
  const { t } = useTranslation()
  return ['editor', 'viewer', 'admin'].map((r) => (
    <option key={r} value={r}>{t(`admin.users.role.${r}`)}</option>
  ))
}
