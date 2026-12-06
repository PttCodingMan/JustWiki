function todayStamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return { iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, label: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}` }
}

// The site title on a notebook card, taped down and stamped with today's date.
export default function LoginNote({ title, subtitle, compact = false }) {
  const stamp = todayStamp()
  return (
    <div className={`login-note${compact ? ' login-note-compact' : ''}`}>
      <span className="login-tape" aria-hidden="true" />
      <time className="login-stamp" dateTime={stamp.iso} aria-hidden="true">{stamp.label}</time>
      <h1 className="login-title">{title}</h1>
      {subtitle && <p className="login-subtitle">{subtitle}</p>}
    </div>
  )
}
