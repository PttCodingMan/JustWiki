import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useSettings from '../store/useSettings'
import PasswordInput from '../components/PasswordInput'
import { BTN, INPUT, errDetail } from '../lib/ui'

// The token sits in the URL fragment (`#token=…`) so it never reaches server
// logs or a Referer header.
function tokenFromHash() {
  const hash = typeof window !== 'undefined' ? window.location.hash : ''
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') || ''
}

// Landing page for the one-time link an admin hands to an invited user, who
// has no password yet (and maybe no SSO to sign in with).
export default function SetupPassword() {
  const { t } = useTranslation()
  const siteName = useSettings((s) => s.site_name)
  const [token] = useState(tokenFromHash)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [username, setUsername] = useState(null)

  const submit = async (e) => {
    e.preventDefault()
    if (password !== confirm) {
      setError(t('setupPassword.mismatch'))
      return
    }
    setError('')
    setBusy(true)
    try {
      const res = await api.post('/auth/setup-password', { token, password })
      setUsername(res.data.username)
      // The token is spent; drop it from the address bar and history.
      window.history.replaceState(null, '', window.location.pathname)
    } catch (err) {
      setError(errDetail(err, t('setupPassword.failed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen grid place-items-center bg-bg px-4">
      <div className="w-full max-w-md bg-surface rounded-2xl shadow-sm border border-hairline p-6 sm:p-8 space-y-4">
        <p className="text-xs uppercase tracking-wider text-text-secondary">{siteName}</p>
        <h1 className="page-title">{t('setupPassword.title')}</h1>
        {!token && <p className="text-sm text-text">{t('setupPassword.invalid')}</p>}
        {token && username !== null && (
          <>
            <p className="text-sm text-text">{t('setupPassword.done', { username })}</p>
            <Link to="/login" className={`inline-block ${BTN}`}>{t('setupPassword.signIn')}</Link>
          </>
        )}
        {token && username === null && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-text">{t('setupPassword.intro')}</p>
            <PasswordInput
              aria-label={t('setupPassword.password')}
              placeholder={t('setupPassword.password')}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className={`w-full ${INPUT}`}
            />
            <PasswordInput
              aria-label={t('setupPassword.confirm')}
              placeholder={t('setupPassword.confirm')}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              className={`w-full ${INPUT}`}
            />
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
            <button type="submit" disabled={busy} className={`w-full ${BTN}`}>
              {t('setupPassword.submit')}
            </button>
          </form>
        )}
      </div>
    </main>
  )
}
