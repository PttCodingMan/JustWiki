import { parseServerTime } from './format'

const pad = (n) => String(n).padStart(2, '0')

/** A server timestamp (UTC) as the value of a datetime-local input, in the reader's time zone. */
export function toLocalInput(value) {
  const d = parseServerTime(value)
  if (!d) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The datetime-local value back as an ISO timestamp, or null to fall back to the creation time. */
export function fromLocalInput(value) {
  return value ? new Date(value).toISOString() : null
}
