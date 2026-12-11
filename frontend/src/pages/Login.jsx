import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import useSettings from '../store/useSettings'
import api from '../api/client'
import AppFooter from '../components/AppFooter'
import { isAppPath } from '../lib/appRoutes'
import PasswordInput from '../components/PasswordInput'
import LoginNote from '../components/LoginNote'
import { AppCodeInput } from '../components/mfa/CodeInput'
import { formatRecoveryCode } from '../components/mfa/codeFormat'

// Only same-origin paths are allowed as a post-login destination. Refuse
// protocol-relative ("//evil.com") or absolute URLs so a crafted link can't
// redirect the user off-site after login.
// 用瀏覽器自己的 URL 規則解析：它會把 "/\evil.com" 的反斜線當成斜線、去掉 tab，
// 只比對字首擋不住這類寫法。
function safeRedirect(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('/')) return '/'
  let url
  try {
    url = new URL(raw, window.location.origin)
  } catch {
    return '/'
  }
  if (url.origin !== window.location.origin) return '/'
  return url.pathname + url.search + url.hash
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

const MFA_CHALLENGE_EXPIRED = 'MFA challenge expired'

// 密碼通過後的第二步：驗證器的 6 位數驗證碼，或改用一組復原碼。
function MfaStep({ inputClass, onVerify, onStartOver }) {
  const { t } = useTranslation()
  const [kind, setKind] = useState('app')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // 打滿 6 碼會自動送出；同一時間按下按鈕不要再送一次。
  const busyRef = useRef(false)
  const isApp = kind === 'app'

  const verify = async (value) => {
    if (busyRef.current) return
    busyRef.current = true
    setError('')
    setBusy(true)
    try {
      await onVerify(value)
    } catch (err) {
      if (err?.response?.data?.detail === MFA_CHALLENGE_EXPIRED) {
        onStartOver(t('login.mfa.expired'))
        return
      }
      setCode('')
      if (err?.response?.status === 429) setError(t('login.mfa.tooManyAttempts'))
      else setError(t(isApp ? 'login.mfa.invalidApp' : 'login.mfa.invalidRecovery'))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    verify(code)
  }

  const switchKind = () => {
    setKind(isApp ? 'recovery' : 'app')
    setCode('')
    setError('')
  }

  return (
    <div className="animate-pop">
      <h2 className="font-display text-[2rem] leading-tight text-text mb-2">{t('login.mfa.title')}</h2>
      <p className="text-[15px] leading-relaxed text-text-secondary mb-7 text-pretty">
        {t(isApp ? 'login.mfa.introApp' : 'login.mfa.introRecovery')}
      </p>
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && <LoginAlert>{error}</LoginAlert>}
        <div>
          <label htmlFor="login-mfa-code" className="block text-[13px] font-medium text-text-secondary mb-1.5">
            {t(isApp ? 'login.mfa.appLabel' : 'login.mfa.recoveryLabel')}
          </label>
          {isApp ? (
            <AppCodeInput
              key="app"
              id="login-mfa-code"
              value={code}
              onChange={setCode}
              onComplete={verify}
              invalid={!!error}
              autoFocus
            />
          ) : (
            <input
              key="recovery"
              id="login-mfa-code"
              type="text"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              value={code}
              onChange={(e) => setCode(formatRecoveryCode(e.target.value))}
              aria-invalid={error ? true : undefined}
              className={`${inputClass} mfa-code-input`}
              autoFocus
              required
            />
          )}
        </div>
        <button type="submit" disabled={busy} className="btn-primary w-full !h-11 !text-[15px] mt-2">
          {t('login.mfa.verify')}
        </button>
      </form>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 text-sm">
        <button type="button" onClick={switchKind} className="inline-flex items-center min-h-11 text-primary hover:underline underline-offset-4">
          {t(isApp ? 'login.mfa.useRecovery' : 'login.mfa.useApp')}
        </button>
        <button type="button" onClick={() => onStartOver('')} className="inline-flex items-center min-h-11 text-text-secondary hover:text-text hover:underline underline-offset-4">
          {t('login.mfa.startOver')}
        </button>
      </div>
    </div>
  )
}

function LoginAlert({ children }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 bg-red-500/8 text-red-700 dark:text-red-300 ring-1 ring-inset ring-red-500/20 px-3.5 py-3 rounded-xl text-sm animate-pop">
      <svg className="w-4 h-4 mt-0.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>
      {children}
    </div>
  )
}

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
  const [mfaPending, setMfaPending] = useState(false)
  const { login, loginMfa } = useAuth()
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

  const goToTarget = () => {
    const target = safeRedirect(searchParams.get('redirect'))
    // A path the SPA doesn't route (an old wiki URL) is answered by the
    // server, which only redirects it for a signed-in reader.
    if (isAppPath(target)) navigate(target)
    else window.location.assign(target)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    let result
    try {
      result = await login(username, password)
    } catch {
      setError(t('common.invalidCredentials'))
      return
    }
    if (result?.mfa_required) {
      setPassword('')
      setMfaPending(true)
      return
    }
    goToTarget()
  }

  const verifyMfa = async (code) => {
    await loginMfa(code)
    goToTarget()
  }

  const startOver = (message) => {
    setMfaPending(false)
    setError(message)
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

          {mfaPending ? (
            <MfaStep inputClass={inputClass} onVerify={verifyMfa} onStartOver={startOver} />
          ) : (
          <>
          <h2 className="hidden lg:block font-display text-[2rem] leading-none text-text mb-8">
            {t('common.logIn')}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-5">
            {error && <LoginAlert>{error}</LoginAlert>}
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
          </>
          )}
        </div>
        <AppFooter className="lg:absolute lg:bottom-6 lg:inset-x-0 mt-16 lg:mt-0" />
      </section>
    </div>
  )
}
