import { useTranslation } from 'react-i18next'
import { TD } from '../lib/ui'

/** Rounded settings card with a title row and optional actions / intro. */
export function Card({ title, actions, intro, children }) {
  return (
    <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
      <div className={`flex items-center justify-between gap-3 flex-wrap ${intro ? 'mb-1' : 'mb-4'}`}>
        <h2 className="section-title">{title}</h2>
        {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
      </div>
      {intro && <p className="text-sm text-text-secondary mb-4">{intro}</p>}
      {children}
    </div>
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
