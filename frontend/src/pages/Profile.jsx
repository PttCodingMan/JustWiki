import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import api from '../api/client'
import useAsync from '../hooks/useAsync'
import { errDetail } from '../lib/ui'
import useSettings from '../store/useSettings'
import usePages from '../store/usePages'
import { flattenTree } from '../lib/pageTree'
import ConfirmDialog from '../components/ConfirmDialog'
import PasswordInput from '../components/PasswordInput'
import MfaCard from '../components/mfa/MfaCard'
import SectionRail from '../components/SectionRail'
import { parseServerTime } from '../lib/format'

export default function Profile() {
  const { t } = useTranslation()
  const passwordMinLength = useSettings((s) => s.password_min_length)
  const emailEnabled = useSettings((s) => s.email_enabled)
  const { checkAuth } = useAuth()
  const [profile, setProfile] = useState(null)
  const [form, setForm] = useState({ display_name: '', email: '', bio: '' })
  // Mirrors BIO_MAX_LEN in backend/app/routers/auth_router.py.
  const BIO_MAX_LEN = 1000
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  // Password change
  const [pwForm, setPwForm] = useState({ old_password: '', new_password: '', confirm_password: '' })
  const [pwSaving, setPwSaving] = useState(false)
  const [pwMessage, setPwMessage] = useState(null)

  useEffect(() => {
    loadProfile()
  }, [])

  const loadProfile = async () => {
    try {
      const res = await api.get('/auth/profile')
      setProfile(res.data)
      setForm({
        display_name: res.data.display_name || '',
        email: res.data.email || '',
        bio: res.data.bio || '',
      })
    } catch {
      /* ignore */
    }
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      const res = await api.put('/auth/profile', form)
      setProfile(res.data)
      setMessage({ type: 'success', text: t('profile.edit.success') })
      checkAuth()
    } catch (err) {
      setMessage({ type: 'error', text: err?.response?.data?.detail || t('profile.edit.failed') })
    } finally {
      setSaving(false)
    }
  }

  const handlePasswordChange = async (e) => {
    e.preventDefault()
    setPwMessage(null)

    if (pwForm.new_password.length < passwordMinLength) {
      setPwMessage({ type: 'error', text: t('profile.password.tooShort', { min: passwordMinLength }) })
      return
    }
    if (pwForm.new_password !== pwForm.confirm_password) {
      setPwMessage({ type: 'error', text: t('profile.password.mismatch') })
      return
    }

    setPwSaving(true)
    try {
      await api.put('/auth/password', {
        old_password: pwForm.old_password,
        new_password: pwForm.new_password,
      })
      setPwMessage({ type: 'success', text: t('profile.password.success') })
      setPwForm({ old_password: '', new_password: '', confirm_password: '' })
    } catch (err) {
      setPwMessage({ type: 'error', text: err?.response?.data?.detail || t('profile.password.failed') })
    } finally {
      setPwSaving(false)
    }
  }

  if (!profile) {
    return <div className="text-center text-text-tertiary mt-8">{t('common.loading')}</div>
  }

  const sections = [
    ['profile-account', t('profile.account.title')],
    ['profile-edit', t('profile.edit.title')],
    ...(emailEnabled ? [['profile-digest', t('profile.digest.title')]] : []),
    ['profile-tokens', t('tokens.title')],
    ['profile-password', t('profile.password.title')],
    ['profile-mfa', t('mfa.title')],
  ].map(([id, title]) => ({ id, title }))

  return (
    <div className="page-frame page-frame--rail">
      <div className="min-w-0 space-y-6">
        <h1 className="page-title">{t('profile.title')}</h1>

        {/* Account Info */}
        <div id="profile-account" className="scroll-mt-6">
          <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="section-title">{t('profile.account.title')}</h2>
              <Link
                to={`/u/${encodeURIComponent(profile.username)}`}
                className="text-sm text-primary hover:underline"
              >
                {t('profile.account.viewPublic')}
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-text-secondary">{t('profile.account.username')}</span>
                <p className="font-medium text-text">{profile.username}</p>
              </div>
              <div>
                <span className="text-text-secondary">{t('profile.account.role')}</span>
                <p className="font-medium text-text">{t(`admin.users.role.${profile.role}`)}</p>
              </div>
              <div>
                <span className="text-text-secondary">{t('profile.account.created')}</span>
                <p className="font-medium text-text">
                  {parseServerTime(profile.created_at)?.toLocaleDateString() ?? '-'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Edit Profile */}
        <div id="profile-edit" className="scroll-mt-6">
          <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
            <h2 className="section-title mb-4">{t('profile.edit.title')}</h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-text mb-1">{t('profile.edit.displayName')}</label>
                <input
                  type="text"
                  value={form.display_name}
                  maxLength={100}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                  placeholder={t('profile.edit.displayNamePlaceholder')}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text mb-1">{t('profile.edit.email')}</label>
                <input
                  type="email"
                  value={form.email}
                  maxLength={254}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder={t('profile.edit.emailPlaceholder')}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <div className="flex items-baseline justify-between mb-1">
                  <label className="block text-sm font-medium text-text">{t('profile.edit.bio')}</label>
                  <span
                    className={`text-xs ${
                      form.bio.length > BIO_MAX_LEN ? 'text-red-600' : 'text-text-secondary'
                    }`}
                  >
                    {form.bio.length}/{BIO_MAX_LEN}
                  </span>
                </div>
                <textarea
                  value={form.bio}
                  onChange={(e) => setForm({ ...form, bio: e.target.value })}
                  placeholder={t('profile.edit.bioPlaceholder')}
                  rows={4}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary resize-y"
                />
                <p className="mt-1 text-xs text-text-secondary">{t('profile.edit.bioHint')}</p>
              </div>
              {message && (
                <div className={`p-3 rounded-lg text-sm ${message.type === 'success' ? 'bg-green-500/10 text-green-700 dark:text-green-300 border border-green-500/25' : 'bg-red-500/10 text-red-600 dark:text-red-300 border border-red-500/25'}`}>
                  {message.text}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50"
                >
                  {saving ? t('profile.edit.saving') : t('profile.edit.save')}
                </button>
              </div>
            </form>
          </div>
        </div>

        {emailEnabled && (
          <div id="profile-digest" className="scroll-mt-6">
            <DigestCard profile={profile} onSaved={setProfile} />
          </div>
        )}

        {/* API Tokens */}
        <div id="profile-tokens" className="scroll-mt-6">
          <ApiTokensCard role={profile.role} />
        </div>

        {/* Change Password */}
        <div id="profile-password" className="scroll-mt-6">
          <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
            <h2 className="section-title mb-4">{t('profile.password.title')}</h2>
            <form onSubmit={handlePasswordChange} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-text mb-1">{t('profile.password.current')}</label>
                <PasswordInput
                  value={pwForm.old_password}
                  onChange={(e) => setPwForm({ ...pwForm, old_password: e.target.value })}
                  required
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text mb-1">{t('profile.password.new')}</label>
                <PasswordInput
                  value={pwForm.new_password}
                  onChange={(e) => setPwForm({ ...pwForm, new_password: e.target.value })}
                  required
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text mb-1">{t('profile.password.confirm')}</label>
                <PasswordInput
                  value={pwForm.confirm_password}
                  onChange={(e) => setPwForm({ ...pwForm, confirm_password: e.target.value })}
                  required
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
                />
              </div>
              {pwMessage && (
                <div className={`p-3 rounded-lg text-sm ${pwMessage.type === 'success' ? 'bg-green-500/10 text-green-700 dark:text-green-300 border border-green-500/25' : 'bg-red-500/10 text-red-600 dark:text-red-300 border border-red-500/25'}`}>
                  {pwMessage.text}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-2 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50"
                >
                  {pwSaving ? t('profile.password.saving') : t('profile.password.change')}
                </button>
              </div>
            </form>
          </div>
        </div>

        <div id="profile-mfa" className="scroll-mt-6">
          <MfaCard username={profile.username} />
        </div>
      </div>
      <SectionRail sections={sections} />
    </div>
  )
}

const DIGEST_FREQUENCIES = ['off', 'daily', 'weekly']
const DIGEST_LANGUAGES = ['en', 'zh-TW', 'ja', 'ko']

export function DigestCard({ profile, onSaved }) {
  const { t, i18n } = useTranslation()
  const emailEnabled = useSettings((s) => s.email_enabled)
  const digestHour = useSettings((s) => s.digest_hour)
  const [frequency, setFrequency] = useState(profile.digest_frequency)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => { setFrequency(profile.digest_frequency) }, [profile.digest_frequency])

  if (!emailEnabled) return null
  const hasEmail = Boolean(profile.email)

  const choose = async (next) => {
    setFrequency(next)
    setSaving(true)
    setMessage(null)
    const language = DIGEST_LANGUAGES.includes(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'en'
    try {
      const res = await api.put('/auth/profile', { digest_frequency: next, digest_language: language })
      onSaved(res.data)
      setMessage({ type: 'success', text: t('profile.digest.saved') })
    } catch (err) {
      setFrequency(profile.digest_frequency)
      setMessage({ type: 'error', text: errDetail(err, t('profile.digest.failed')) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
      <h2 className="section-title mb-1">{t('profile.digest.title')}</h2>
      <p className="text-sm text-text-secondary mb-4">
        {t('profile.digest.intro', { hour: String(digestHour).padStart(2, '0') })}
      </p>
      <fieldset className="flex flex-wrap gap-x-6 gap-y-2" disabled={saving}>
        <legend className="sr-only">{t('profile.digest.title')}</legend>
        {DIGEST_FREQUENCIES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm text-text">
            <input
              type="radio"
              name="digest_frequency"
              value={value}
              checked={frequency === value}
              disabled={value !== 'off' && !hasEmail}
              onChange={() => choose(value)}
            />
            {t(`profile.digest.${value}`)}
          </label>
        ))}
      </fieldset>
      {!hasEmail && <p className="mt-3 text-xs text-text-secondary">{t('profile.digest.needEmail')}</p>}
      {message && (
        <p className={`mt-3 text-sm ${message.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>
          {message.text}
        </p>
      )}
    </div>
  )
}

export function ApiTokensCard({ role }) {
  const { t } = useTranslation()
  // Reloads after create/revoke keep showing the current list.
  const tokensQ = useAsync(() => api.get('/auth/tokens').then((res) => res.data))
  const tokens = tokensQ.data || []
  const loading = tokensQ.loading && !tokensQ.data
  const load = tokensQ.reload
  const [actionErr, setErr] = useState(null)
  const err = actionErr || (tokensQ.error && errDetail(tokensQ.error, t('tokens.failedLoad')))
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newExpiry, setNewExpiry] = useState(30)
  const [newScope, setNewScope] = useState('write')
  const [newRoot, setNewRoot] = useState('')
  const tree = usePages((s) => s.tree)
  const fetchTree = usePages((s) => s.fetchTree)
  // The one-shot plaintext token we just minted; cleared when the user
  // dismisses the banner. Never stored — refreshing the page forgets it.
  const [justCreated, setJustCreated] = useState(null)
  const [copied, setCopied] = useState(false)
  const [toRevoke, setToRevoke] = useState(null)

  const isViewer = role === 'viewer'

  useEffect(() => {
    if (!isViewer) fetchTree().catch(() => {})
  }, [isViewer, fetchTree])

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!newName.trim()) return
    setCreating(true)
    setErr(null)
    try {
      const res = await api.post('/auth/tokens', {
        name: newName.trim(),
        expires_in_days: Number(newExpiry),
        scope: newScope,
        ...(newRoot ? { root_slug: newRoot } : {}),
      })
      setJustCreated(res.data)
      setNewName('')
      setNewExpiry(30)
      setNewScope('write')
      setNewRoot('')
      await load()
    } catch (e) {
      setErr(e?.response?.data?.detail || t('tokens.failedCreate'))
    } finally {
      setCreating(false)
    }
  }

  const handleCopy = async () => {
    if (!justCreated?.token) return
    try {
      await navigator.clipboard.writeText(justCreated.token)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore */
    }
  }

  const confirmRevoke = async () => {
    if (!toRevoke) return
    try {
      await api.delete(`/auth/tokens/${toRevoke.id}`)
      await load()
    } catch (e) {
      setErr(e?.response?.data?.detail || t('tokens.failedRevoke'))
    } finally {
      setToRevoke(null)
    }
  }

  const fmt = (ts) => parseServerTime(ts)?.toLocaleString() ?? '—'

  return (
    <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-6">
      <div className="flex items-start justify-between mb-1">
        <h2 className="section-title">{t('tokens.title')}</h2>
      </div>
      <p className="text-sm text-text-secondary mb-4">
        {t('tokens.intro1')}{' '}
        <code className="text-xs bg-surface-hover px-1 py-0.5 rounded">Authorization: Bearer &lt;token&gt;</code>.{' '}
        {t('tokens.intro2')}
      </p>

      {justCreated && (
        <div className="mb-4 p-3 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-300">
          <div className="font-medium text-sm mb-1">
            {t('tokens.copyNow')}
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs break-all bg-white/70 p-2 rounded border border-amber-500/25">
              {justCreated.token}
            </code>
            <button
              onClick={handleCopy}
              className="px-3 py-1.5 text-sm rounded-lg bg-amber-600 text-white hover:bg-amber-700"
            >
              {copied ? t('tokens.copied') : t('tokens.copy')}
            </button>
            <button
              onClick={() => setJustCreated(null)}
              className="px-3 py-1.5 text-sm rounded-lg border border-amber-500/35 hover:bg-amber-100"
            >
              {t('tokens.dismiss')}
            </button>
          </div>
        </div>
      )}

      {!isViewer && (
        <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-2 mb-4">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-sm font-medium text-text mb-1">{t('tokens.name')}</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('tokens.namePlaceholder')}
              maxLength={100}
              required
              className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
            />
          </div>
          <div className="w-40">
            <label className="block text-sm font-medium text-text mb-1">{t('tokens.expires')}</label>
            <select
              value={newExpiry}
              onChange={(e) => setNewExpiry(e.target.value)}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
            >
              <option value={30}>{t('tokens.expiresDays', { count: 30 })}</option>
              <option value={90}>{t('tokens.expiresDays', { count: 90 })}</option>
              <option value={365}>{t('tokens.expiresDays', { count: 365 })}</option>
              <option value={0}>{t('tokens.expiresNever')}</option>
            </select>
          </div>
          <div className="w-40">
            <label htmlFor="token-scope" className="block text-sm font-medium text-text mb-1">{t('tokens.scope')}</label>
            <select
              id="token-scope"
              value={newScope}
              onChange={(e) => setNewScope(e.target.value)}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
            >
              <option value="write">{t('tokens.scopeOption.write')}</option>
              <option value="read">{t('tokens.scopeOption.read')}</option>
            </select>
          </div>
          <div className="w-56">
            <label htmlFor="token-root" className="block text-sm font-medium text-text mb-1">{t('tokens.root')}</label>
            <select
              id="token-root"
              value={newRoot}
              onChange={(e) => setNewRoot(e.target.value)}
              aria-describedby="token-root-hint"
              className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text focus:outline-none focus:border-primary"
            >
              <option value="">{t('tokens.rootAll')}</option>
              {flattenTree(tree).map((p) => (
                <option key={p.slug} value={p.slug}>{`${' '.repeat(p.depth)}${p.title}`}</option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="px-4 py-2 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50"
          >
            {creating ? t('tokens.creating') : t('tokens.newToken')}
          </button>
          <p id="token-root-hint" className="basis-full text-xs text-text-secondary">{t('tokens.rootHint')}</p>
        </form>
      )}
      {isViewer && (
        <div className="mb-4 text-sm text-text-secondary">
          {t('tokens.viewerNotice')}
        </div>
      )}

      {err && (
        <div className="mb-3 p-3 rounded-lg text-sm bg-red-500/10 text-red-600 border border-red-500/25">
          {err}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-text-secondary">{t('common.loading')}</div>
      ) : tokens.length === 0 ? (
        <div className="text-sm text-text-secondary">{t('tokens.empty')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-secondary border-b border-border">
                <th className="py-2 pr-2">{t('tokens.col.name')}</th>
                <th className="py-2 pr-2">{t('tokens.col.prefix')}</th>
                <th className="py-2 pr-2">{t('tokens.col.scope')}</th>
                <th className="py-2 pr-2">{t('tokens.col.root')}</th>
                <th className="py-2 pr-2">{t('tokens.col.lastUsed')}</th>
                <th className="py-2 pr-2">{t('tokens.col.expires')}</th>
                <th className="py-2 pr-2">{t('tokens.col.status')}</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((tok) => {
                const revoked = !!tok.revoked_at
                const expired =
                  !revoked && tok.expires_at && new Date(tok.expires_at.replace(' ', 'T') + 'Z') <= new Date()
                const status = revoked
                  ? t('tokens.status.revoked')
                  : expired
                    ? t('tokens.status.expired')
                    : t('tokens.status.active')
                const statusCls = revoked || expired
                  ? 'text-text-secondary'
                  : 'text-green-700 dark:text-green-300'
                return (
                  <tr key={tok.id} className="border-b border-border/60">
                    <td className="py-2 pr-2 font-medium text-text">{tok.name}</td>
                    <td className="py-2 pr-2 font-mono text-xs text-text-secondary">
                      {tok.prefix || '—'}
                    </td>
                    <td className="py-2 pr-2 text-text-secondary">{t(`tokens.scopeOption.${tok.scope}`)}</td>
                    <td className="py-2 pr-2 text-text-secondary">
                      {tok.root_slug ? (
                        <Link to={`/page/${tok.root_slug}`} className="text-primary hover:underline">{tok.root_title}</Link>
                      ) : tok.root_page_id != null ? t('tokens.rootDeleted') : t('tokens.rootAll')}
                    </td>
                    <td className="py-2 pr-2 text-text-secondary">{fmt(tok.last_used)}</td>
                    <td className="py-2 pr-2 text-text-secondary">
                      {tok.expires_at ? fmt(tok.expires_at) : t('tokens.expiresNever')}
                    </td>
                    <td className={`py-2 pr-2 ${statusCls}`}>{status}</td>
                    <td className="py-2 text-right">
                      {!revoked && (
                        <button
                          onClick={() => setToRevoke(tok)}
                          className="px-2 py-1 text-xs rounded-lg border border-border text-red-600 hover:bg-red-50"
                        >
                          {t('tokens.revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!toRevoke}
        title={t('tokens.confirmTitle')}
        description={toRevoke && t('tokens.confirmBody', { name: toRevoke.name })}
        confirmLabel={t('tokens.revoke')}
        variant="danger"
        onConfirm={confirmRevoke}
        onCancel={() => setToRevoke(null)}
      />
    </div>
  )
}
