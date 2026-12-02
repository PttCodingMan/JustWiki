import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import useSettings from '../store/useSettings'
import api from '../api/client'
import AppFooter from '../components/AppFooter'
import { isAppPath } from '../lib/appRoutes'
import PasswordInput from '../components/PasswordInput'

// Only same-origin paths are allowed as a post-login destination. Refuse
// protocol-relative ("//evil.com") or absolute URLs so a crafted link can't
// redirect the user off-site after login.
function safeRedirect(raw) {
  if (!raw || typeof raw !== 'string') return '/'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/'
  return raw
}

function todayStamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return { iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, label: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}` }
}

// The site title on a notebook card, taped down and stamped with today's date.
function LoginNote({ title, subtitle, compact = false }) {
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

const SSO_ERROR_CODES = new Set([
  'not_invited',
  'domain_not_allowed',
  'email_not_verified',
  'email_not_allowed',
  'group_not_allowed',
  'github_no_email',
  'no_email',
  'oauth_failed',
  'user_disabled',
  'unknown_provider',
  'username_collision',
  'email_link_blocked',
])

export default function Login() {
  const { t } = useTranslation()

  const ssoError = (code, detail) => {
    if (!code) return ''
    if (SSO_ERROR_CODES.has(code)) return t(`login.ssoErrors.${code}`)
    return detail || t('login.ssoErrors.default')
  }

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [searchParams] = useSearchParams()
  // Seed the error banner from ?error=<code> so the Login page can surface
  // OAuth callback failures. Lazy init (vs useEffect + setState) avoids the
  // cascading-render lint warning — the error only ever comes from this query
  // string on mount or from the submit handler afterwards.
  const [error, setError] = useState(() => {
    const code = searchParams.get('error')
    return code ? ssoError(code, searchParams.get('detail')) : ''
  })
  const [providers, setProviders] = useState([])
  const { login } = useAuth()
  const loginTitle = useSettings((s) => s.login_title)
  const loginSubtitle = useSettings((s) => s.login_subtitle)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    api.get('/auth/providers')
      .then((res) => { if (!cancelled) setProviders(Array.isArray(res.data) ? res.data : []) })
      .catch(() => { /* OIDC disabled; no-op */ })
    return () => { cancelled = true }
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await login(username, password)
      const target = safeRedirect(searchParams.get('redirect'))
      // A path the SPA doesn't route (an old wiki URL) is answered by the
      // server, which only redirects it for a signed-in reader.
      if (isAppPath(target)) navigate(target)
      else window.location.assign(target)
    } catch {
      setError(t('common.invalidCredentials'))
    }
  }

  const ssoHref = (providerId) => {
    const redirect = safeRedirect(searchParams.get('redirect'))
    const qs = new URLSearchParams({ redirect }).toString()
    return `/api/auth/oauth/${encodeURIComponent(providerId)}/login?${qs}`
  }

  const inputClass =
    'w-full h-11 px-3.5 rounded-lg border border-border bg-surface text-text text-[15px] outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-text-tertiary hover:border-text-tertiary/50 focus:border-primary focus:ring-4 focus:ring-primary/15'

  return (
    <div className="min-h-screen grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] bg-bg">
      {/* Brand panel */}
      <section className="paper spread-left relative hidden lg:flex flex-col justify-center p-12 xl:p-20">
        <LoginNote title={loginTitle} subtitle={loginSubtitle} />
      </section>

      {/* Form panel */}
      <section className="spread-right relative flex flex-col justify-start lg:justify-center px-6 py-12 sm:px-12 bg-surface">
        <div className="w-full max-w-[22rem] mx-auto">
          <div className="lg:hidden paper -mx-6 sm:-mx-12 -mt-12 mb-10 px-6 sm:px-12 pt-14 pb-10 border-b border-border">
            <LoginNote title={loginTitle} subtitle={loginSubtitle} compact />
          </div>

          <h2 className="hidden lg:block font-display text-[2rem] leading-none text-text mb-8">
            {t('common.logIn')}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div role="alert" className="flex items-start gap-2.5 bg-red-500/8 text-red-700 dark:text-red-300 ring-1 ring-inset ring-red-500/20 px-3.5 py-3 rounded-xl text-sm animate-pop">
                <svg className="w-4 h-4 mt-0.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>
                {error}
              </div>
            )}
            <div>
              <label htmlFor="login-username" className="block text-[13px] font-medium text-text-secondary mb-1.5">{t('common.username')}</label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={inputClass}
                autoFocus
              />
            </div>
            <div>
              <label htmlFor="login-password" className="block text-[13px] font-medium text-text-secondary mb-1.5">{t('common.password')}</label>
              <PasswordInput
                id="login-password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
            </div>
            <button type="submit" className="btn-primary w-full !h-11 !text-[15px] mt-2">
              {t('common.logIn')}
            </button>
          </form>

          {providers.length > 0 && (
            <>
              <div className="flex items-center gap-3 my-7">
                <div className="flex-1 h-px bg-border" />
                <span className="eyebrow">{t('common.or')}</span>
                <div className="flex-1 h-px bg-border" />
              </div>
              <div className="space-y-2.5">
                {providers.map((p) => (
                  <a
                    key={p.id}
                    href={ssoHref(p.id)}
                    className="flex items-center justify-center gap-2 w-full h-11 border border-border bg-surface rounded-lg text-sm font-medium text-text hover:bg-surface-hover hover:border-text-tertiary/50 transition-colors"
                  >
                    {t('common.continueWith', { provider: p.name })}
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
        <AppFooter className="lg:absolute lg:bottom-6 lg:inset-x-0 mt-16 lg:mt-0" />
      </section>
    </div>
  )
}
