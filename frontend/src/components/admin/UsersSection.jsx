import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Card, Tabs, DataTable, Badge, RoleOptions } from '../ui'
import useAsync from '../../hooks/useAsync'
import { parseServerTime } from '../../lib/format'
import {
  INPUT,
  BTN_SM,
  BTN_SM_ALT,
  BTN_GO,
  LINK_BTN,
  DEL_BTN,
  TD,
  SUB_FORM,
  errDetail,
  isTrue,
  fmtDate,
} from '../../lib/ui'
import PasswordInput from '../PasswordInput'
import { askConfirm } from '../../lib/askConfirm'
import { attempt, list } from './request'

// The one-time setup link for an invited user, with a copy button. The
// server returns a site-relative path; the admin needs the full URL.
function SetupLinkNotice({ link, onClose }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const url = `${window.location.origin}${link.setup_path}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      // Clipboard blocked (e.g. plain http): the field is selectable.
    }
  }
  return (
    <div className={SUB_FORM} role="status">
      <p className="text-sm text-text font-medium">{t('admin.users.setupLinkFor', { username: link.username })}</p>
      <p className="text-xs text-text-secondary mt-1 mb-2">
        {t('admin.users.setupLinkHint', { expires: parseServerTime(link.setup_expires_at)?.toLocaleString() })}
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          readOnly
          value={url}
          aria-label={t('admin.users.setupLinkFor', { username: link.username })}
          onFocus={(e) => e.target.select()}
          className={`flex-1 min-w-0 font-mono text-xs ${INPUT}`}
        />
        <div className="flex gap-2">
          <button type="button" onClick={copy} className={BTN_SM}>
            {copied ? t('admin.users.setupLinkCopied') : t('admin.users.setupLinkCopy')}
          </button>
          <button type="button" onClick={onClose} className={BTN_SM_ALT}>{t('admin.users.setupLinkClose')}</button>
        </div>
      </div>
    </div>
  )
}

const EMPTY_USER = { username: '', password: '', role: 'editor' }
const EMPTY_INVITE = { email: '', display_name: '', role: 'editor' }

export default function UsersSection() {
  const { t } = useTranslation()
  const [tab, setTab] = useState('active')
  const { data: users = [], reload: loadUsers } = useAsync(() => api.get('/users').then((r) => r.data.users || []))
  const { data: deletedUsers = [], reload: loadDeleted } = useAsync(
    () => api.get('/users/deleted').then(list), [tab], { skip: tab !== 'deleted' },
  )
  const [showForm, setShowForm] = useState(null) // 'create' | 'invite' | null
  const [form, setForm] = useState(EMPTY_USER)
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)

  // { username, setup_path, setup_expires_at } of the last one-time setup
  // link issued, shown until dismissed so the admin can copy it.
  const [setupLink, setSetupLink] = useState(null)

  const submit = (url, body, reset, fallback, onDone) => async (e) => {
    e.preventDefault()
    setError('')
    try {
      const res = await api.post(url, body)
      reset()
      setShowForm(null)
      onDone?.(res.data)
      loadUsers()
    } catch (err) {
      setError(errDetail(err, fallback))
    }
  }
  const handleCreate = submit('/users', form, () => setForm(EMPTY_USER), t('admin.users.createFailed'))
  const handleInvite = submit(
    '/users/invite', inviteForm, () => setInviteForm(EMPTY_INVITE), t('admin.users.inviteFailed'),
    (data) => data.setup_path && setSetupLink(data),
  )
  const handleSetupLink = (u) => attempt(async () => {
    const res = await api.post(`/users/${u.id}/setup-link`)
    setSetupLink({ username: u.username, ...res.data })
  }, t('admin.users.setupLinkFailed'))

  const update = (u, body, fallback) => attempt(async () => {
    await api.put(`/users/${u.id}`, body)
    loadUsers()
  }, fallback)

  const handleDelete = async (u) => {
    const [title, ...rest] = t('admin.users.confirmDelete', { username: u.username }).split('\n\n')
    if (!(await askConfirm({ title, message: rest.join('\n\n'), confirmLabel: t('admin.users.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/users/${u.id}`)
      loadUsers()
      // Keep the deleted list in sync even if it hasn't been opened yet,
      // so switching tabs later shows the fresh row without a flash.
      loadDeleted()
    }, t('admin.users.deleteFailed'))
  }

  const handleResetMfa = async (u) => {
    if (!(await askConfirm({ title: t('admin.users.confirmResetMfa', { username: u.username }), confirmLabel: t('admin.users.resetMfa'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/users/${u.id}/mfa`)
      loadUsers()
    }, t('admin.users.resetMfaFailed'))
  }

  const handleToggleActive = async (u) => {
    const nextActive = u.is_active === 0 || u.is_active === false
    if (!nextActive && !(await askConfirm({ title: t('admin.users.confirmDeactivate', { username: u.username }), confirmLabel: t('admin.users.deactivate'), variant: 'danger' }))) return
    return update(u, { is_active: nextActive }, t('admin.users.statusUpdateFailed'))
  }

  // A self-edited profile email isn't trusted for SSO email linking (so
  // nobody can claim a colleague's address). Re-saving it as an admin marks
  // it trusted, letting that user's first SSO login link to this account.
  const handleConfirmEmail = async (u) => {
    if (!(await askConfirm({ title: t('admin.users.confirmEmailPrompt', { username: u.username, email: u.email }), confirmLabel: t('admin.users.confirmEmail') }))) return
    return update(u, { email: u.email }, t('admin.users.confirmEmailFailed'))
  }

  // Try restoring to the original username; if that slot is now occupied,
  // backend replies 409 — we prompt the admin for a replacement and retry once.
  const handleRestore = async (u) => {
    setBusyId(u.id)
    const restore = async (body) => {
      await api.post(`/users/${u.id}/restore`, body)
      await Promise.all([loadUsers(), loadDeleted()])
    }
    try {
      await restore({})
    } catch (err) {
      if (err?.response?.status !== 409) {
        alert(errDetail(err, t('admin.users.restoreFailed')))
      } else {
        const alternative = prompt(
          t('admin.users.restorePrompt', { username: u.original_username }),
          t('admin.users.restoreSuggestion', { username: u.original_username || 'user' }),
        )
        if (alternative?.trim()) {
          await attempt(() => restore({ username: alternative.trim() }), t('admin.users.restoreFailed'))
        }
      }
    } finally {
      setBusyId(null)
    }
  }

  const count = (n) => n > 0 && <span className="text-xs opacity-70">({n})</span>
  const toggleForm = (name) => { setShowForm((cur) => (cur === name ? null : name)); setError('') }
  const formRow = (onSubmit, fields, submitLabel, intro) => (
    <form onSubmit={onSubmit} className={SUB_FORM}>
      {intro && <p className="text-xs text-text-secondary mb-2">{intro}</p>}
      <div className="flex flex-col sm:flex-row gap-3">
        {fields}
        <button type="submit" className={BTN_GO}>{submitLabel}</button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </form>
  )

  return (
    <Card
      title={t('admin.users.title')}
      actions={<>
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            ['active', <>{t('admin.users.tabActive')} {count(users.length)}</>],
            ['deleted', <>{t('admin.users.tabDeleted')} {count(deletedUsers.length)}</>],
          ]}
        />
        {tab === 'active' && <>
          <button onClick={() => toggleForm('invite')} className={BTN_SM_ALT} title={t('admin.users.inviteSsoTitle')}>
            {t('admin.users.inviteSso')}
          </button>
          <button onClick={() => toggleForm('create')} className={BTN_SM}>{t('admin.users.addUser')}</button>
        </>}
      </>}
    >
      {tab === 'active' && showForm === 'invite' && formRow(handleInvite, <>
        <input
          type="email"
          placeholder={t('admin.users.emailPlaceholder')}
          value={inviteForm.email}
          onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
          required
          className={`flex-1 ${INPUT}`}
        />
        <input
          type="text"
          placeholder={t('admin.users.displayNamePlaceholder')}
          value={inviteForm.display_name}
          onChange={(e) => setInviteForm({ ...inviteForm, display_name: e.target.value })}
          className={`flex-1 ${INPUT}`}
        />
        <select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })} className={INPUT}>
          <RoleOptions />
        </select>
      </>, t('admin.users.inviteBtn'), t('admin.users.inviteIntro'))}

      {tab === 'active' && showForm === 'create' && formRow(handleCreate, <>
        <input
          type="text"
          placeholder={t('admin.users.usernamePlaceholder')}
          value={form.username}
          onChange={(e) => setForm({ ...form, username: e.target.value })}
          required
          className={`flex-1 ${INPUT}`}
        />
        <PasswordInput
          wrapperClassName="flex-1"
          placeholder={t('admin.users.passwordPlaceholder')}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          required
          className={`w-full ${INPUT}`}
        />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={INPUT}>
          <RoleOptions />
        </select>
      </>, t('admin.users.create'))}

      {tab === 'active' && setupLink && (
        <SetupLinkNotice link={setupLink} onClose={() => setSetupLink(null)} />
      )}

      {tab === 'active' && (
        <DataTable cols={['username', 'role', 'status', 'mfa', 'created', 'actions'].map((c) => t(`admin.users.col.${c}`))}>
          {users.map((u) => {
            const inactive = u.is_active === 0 || u.is_active === false
            return (
              <tr key={u.id} className="border-b border-border">
                <td className={`${TD} text-text`}>
                  <Link to={`/u/${encodeURIComponent(u.username)}`} className="hover:underline">{u.username}</Link>
                </td>
                <td className={TD}>
                  <select
                    value={u.role}
                    onChange={(e) => update(u, { role: e.target.value }, t('admin.users.roleUpdateFailed'))}
                    className="text-sm px-2 py-1 border border-border rounded bg-surface text-text"
                  >
                    <RoleOptions />
                  </select>
                </td>
                <td className={TD}>
                  <Badge ok={!inactive}>{inactive ? t('admin.users.status.suspended') : t('admin.users.status.active')}</Badge>
                </td>
                <td className={TD}>
                  {isTrue(u.mfa_enabled)
                    ? <span className="mfa-state-on">{t('admin.users.mfa.on')}</span>
                    : <span className="text-sm text-text-secondary">{t('admin.users.mfa.off')}</span>}
                </td>
                <td className={`${TD} text-text-secondary`}>{fmtDate(u.created_at)}</td>
                <td className={`${TD} text-right whitespace-nowrap`}>
                  {u.email && !u.email_trusted && (
                    <button onClick={() => handleConfirmEmail(u)} title={u.email} className={LINK_BTN}>
                      {t('admin.users.confirmEmail')}
                    </button>
                  )}
                  {!inactive && isTrue(u.can_setup_link) && (
                    <button onClick={() => handleSetupLink(u)} title={t('admin.users.setupLinkTitle')} className={LINK_BTN}>
                      {t('admin.users.setupLink')}
                    </button>
                  )}
                  {isTrue(u.mfa_enabled) && (
                    <button onClick={() => handleResetMfa(u)} className={LINK_BTN}>{t('admin.users.resetMfa')}</button>
                  )}
                  <button onClick={() => handleToggleActive(u)} className={LINK_BTN}>
                    {inactive ? t('admin.users.activate') : t('admin.users.deactivate')}
                  </button>
                  <button onClick={() => handleDelete(u)} className={DEL_BTN}>{t('admin.users.delete')}</button>
                </td>
              </tr>
            )
          })}
        </DataTable>
      )}

      {tab === 'deleted' && (deletedUsers.length === 0 ? (
        <div className="text-center py-8 text-text-secondary">{t('admin.users.emptyDeleted')}</div>
      ) : (
        <DataTable cols={['originalUsername', 'displayName', 'role', 'deleted', 'actions'].map((c) => t(`admin.users.col.${c}`))}>
          {deletedUsers.map((u) => (
            <tr key={u.id} className="border-b border-border">
              <td className={`${TD} text-text`}>{u.original_username || t('admin.users.userNumber', { id: u.id })}</td>
              <td className={`${TD} text-text-secondary`}>{u.display_name || '—'}</td>
              <td className={`${TD} text-text-secondary`}>{u.role}</td>
              <td className={`${TD} text-text-secondary`}>{parseServerTime(u.deleted_at)?.toLocaleString() ?? '—'}</td>
              <td className={`${TD} text-right`}>
                <button
                  onClick={() => handleRestore(u)}
                  disabled={busyId === u.id}
                  className="text-sm text-primary hover:underline disabled:opacity-50"
                >
                  {busyId === u.id ? t('admin.users.restoring') : t('admin.users.restore')}
                </button>
              </td>
            </tr>
          ))}
        </DataTable>
      ))}
    </Card>
  )
}
