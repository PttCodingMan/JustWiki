export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

const RELATIVE_UNITS = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
]

const HAS_ZONE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/

/**
 * A server timestamp as a Date. SQLite's CURRENT_TIMESTAMP gives UTC without
 * a zone ("2026-12-11 08:19:58"), which `new Date` would read as local time;
 * values that carry a zone (Python isoformat) are read as they are.
 */
export function parseServerTime(value) {
  if (value == null || value === '') return null
  if (value instanceof Date || typeof value === 'number') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const text = String(value).trim().replace(' ', 'T')
  const d = new Date(HAS_ZONE.test(text) ? text : `${text}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "3 hours ago" / "in 21 hours" in `lang`, rounded to the largest whole unit. */
export function relativeTime(date, lang, now = new Date()) {
  const seconds = (parseServerTime(date) - now) / 1000
  const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return format.format(0, 'second')
}
