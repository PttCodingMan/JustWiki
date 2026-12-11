import { useState, useEffect, useRef, Fragment } from 'react'
import { Link } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import useAuth from '../store/useAuth'
import useGroups from '../store/useGroups'
import useSettings from '../store/useSettings'
import usePages from '../store/usePages'
import api from '../api/client'
import Editor from '../components/Editor/Editor'
import Modal from '../components/Modal'
import { Card, Tabs, DataTable, Badge, Notice, Field, RoleOptions, PersonName, SelectBox, SelectionBar, BulkFailures } from '../components/ui'
import useSelection from '../hooks/useSelection'
import { runEach } from '../lib/bulk'
import useAsync from '../hooks/useAsync'
import { formatBytes, relativeTime } from '../lib/format'
import { flattenTree } from '../lib/pageTree'
import {
  INPUT, BTN, BTN_SM, BTN_SM_ALT, BTN_SM_DANGER, BTN_GO, BTN_DANGER, LINK_BTN, DEL_BTN, TD, SUB_FORM,
  errDetail, isTrue, fmtDate,
} from '../lib/ui'
import PasswordInput from '../components/PasswordInput'
import ConfirmDialog from '../components/ConfirmDialog'
import { askConfirm } from '../lib/askConfirm'
import SectionRail from '../components/SectionRail'
import { parseServerTime } from '../lib/format'
import PageHeading from '../components/PageHeading'

const list = (res) => (Array.isArray(res.data) ? res.data : [])

/** Run an admin action; on failure alert the server's reason or `fallback`. */
async function attempt(fn, fallback) {
  try {
    await fn()
  } catch (err) {
    alert(errDetail(err, fallback))
  }
}

const SITE_KEYS = [
  'site_name', 'login_title', 'login_subtitle', 'home_page_slug', 'footer_text',
  'session_days', 'session_auto_renew', 'max_upload_mb', 'password_min_length', 'mfa_enforcement',
]
const MFA_ENFORCEMENT_LEVELS = ['off', 'admins', 'all']

function SiteSettingsSection() {
  const { t } = useTranslation()
  const current = useSettings(useShallow((s) => Object.fromEntries(SITE_KEYS.map((k) => [k, s[k]]))))
  const updateSettings = useSettings((s) => s.update)
  const [form, setForm] = useState(current)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => { setForm(current) }, [current])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      await updateSettings({
        ...form,
        session_days: Number(form.session_days),
        max_upload_mb: Number(form.max_upload_mb),
        password_min_length: Number(form.password_min_length),
      })
      setMessage({ type: 'success', text: t('admin.site.saveSuccess') })
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.site.saveFailed')) })
    } finally {
      setSaving(false)
    }
  }

  const input = (key, props) => (
    <input
      type="text"
      value={form[key]}
      onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
      className={`${props.type === 'number' ? 'w-32' : 'w-full'} ${INPUT}`}
      {...props}
    />
  )
  const number = (key, min, max) => input(key, { type: 'number', min, max, required: true })

  return (
    <Card title={t('admin.site.title')} intro={t('admin.site.intro')}>
      <form onSubmit={handleSave} className="space-y-4">
        <Field label={t('admin.site.siteName')} hint={t('admin.site.siteNameHint')}>
          {input('site_name', { placeholder: t('admin.site.siteNamePlaceholder'), maxLength: 80 })}
        </Field>
        <Field
          label={t('admin.site.homeSlug')}
          hint={<>{t('admin.site.homeSlugHintBefore')} <code>/</code> {t('admin.site.homeSlugHintAfter')}</>}
        >
          {input('home_page_slug', { placeholder: t('admin.site.homeSlugPlaceholder'), maxLength: 200 })}
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={t('admin.site.loginTitle')}>
            {input('login_title', { placeholder: t('admin.site.siteNamePlaceholder'), maxLength: 80 })}
          </Field>
          <Field label={t('admin.site.loginSubtitle')}>
            {input('login_subtitle', { placeholder: t('admin.site.loginSubtitlePlaceholder'), maxLength: 200 })}
          </Field>
        </div>
        <Field label={t('admin.site.footer')} hint={t('admin.site.footerHint')}>
          {input('footer_text', { placeholder: t('admin.site.footerPlaceholder'), maxLength: 200 })}
        </Field>
        <div className="pt-4 border-t border-hairline space-y-4">
          <h3 className="text-sm font-semibold text-text">{t('admin.site.accessHeading')}</h3>
          <Field label={t('admin.site.sessionDays')} hint={t('admin.site.sessionDaysHint')}>
            {number('session_days', 1, 365)}
          </Field>
          <div>
            <label className="flex items-center gap-2 text-sm font-medium text-text">
              <input
                type="checkbox"
                checked={form.session_auto_renew}
                onChange={(e) => setForm((prev) => ({ ...prev, session_auto_renew: e.target.checked }))}
              />
              {t('admin.site.sessionAutoRenew')}
            </label>
            <p className="text-xs text-text-secondary mt-1">{t('admin.site.sessionAutoRenewHint')}</p>
          </div>
          <Field label={t('admin.site.maxUploadMb')} hint={t('admin.site.maxUploadMbHint')}>
            {number('max_upload_mb', 1, 100)}
          </Field>
          <Field label={t('admin.site.passwordMinLength')} hint={t('admin.site.passwordMinLengthHint')}>
            {number('password_min_length', 8, 128)}
          </Field>
          <div>
            <label htmlFor="site-mfa-enforcement" className="block text-sm font-medium text-text mb-1">
              {t('admin.site.mfaEnforcement')}
            </label>
            <select
              id="site-mfa-enforcement"
              value={form.mfa_enforcement}
              onChange={(e) => setForm((prev) => ({ ...prev, mfa_enforcement: e.target.value }))}
              className={INPUT}
            >
              {MFA_ENFORCEMENT_LEVELS.map((level) => (
                <option key={level} value={level}>{t(`admin.site.mfaEnforcementOption.${level}`)}</option>
              ))}
            </select>
            <p className="text-xs text-text-secondary mt-1">{t('admin.site.mfaEnforcementHint')}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving} className={BTN}>
            {saving ? t('admin.site.saving') : t('admin.site.save')}
          </button>
          {message && (
            <span className={message.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-red-600'}>
              {message.text}
            </span>
          )}
        </div>
      </form>
    </Card>
  )
}

function EmailSection() {
  const { t } = useTranslation()
  const emailEnabled = useSettings((s) => s.email_enabled)
  const digestHour = useSettings((s) => s.digest_hour)
  const updateSettings = useSettings((s) => s.update)
  const [hour, setHour] = useState(digestHour)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const [testing, setTesting] = useState(false)
  const [testMessage, setTestMessage] = useState(null)

  useEffect(() => { setHour(digestHour) }, [digestHour])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      await updateSettings({ digest_hour: Number(hour) })
      setMessage({ type: 'success', text: t('admin.site.saveSuccess') })
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.site.saveFailed')) })
    } finally {
      setSaving(false)
    }
  }

  const sendTest = async () => {
    setTesting(true)
    setTestMessage(null)
    try {
      const res = await api.post('/settings/test-email')
      setTestMessage({ type: 'success', text: t('admin.email.testSent', { to: res.data.sent_to }) })
    } catch (err) {
      setTestMessage({ type: 'error', text: errDetail(err, t('admin.email.testFailed')) })
    } finally {
      setTesting(false)
    }
  }

  const status = (msg) => msg && (
    <span className={msg.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-red-600'}>
      {msg.text}
    </span>
  )

  return (
    <Card title={t('admin.email.title')} intro={t('admin.email.intro')}>
      {!emailEnabled ? (
        <p className="text-sm text-text">
          {t('admin.email.disabledBefore')} <code>SMTP_HOST</code> {t('admin.email.disabledAfter')}
        </p>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label htmlFor="admin-digest-hour" className="block text-sm font-medium text-text mb-1">
                {t('admin.email.digestHour')}
              </label>
              <input
                id="admin-digest-hour"
                type="number"
                min={0}
                max={23}
                required
                value={hour}
                onChange={(e) => setHour(e.target.value)}
                className={`w-32 ${INPUT}`}
              />
              <p className="text-xs text-text-secondary mt-1">
                {t('admin.email.digestHourHintBefore')} <code>TZ</code> {t('admin.email.digestHourHintAfter')}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={saving} className={BTN}>
                {saving ? t('admin.site.saving') : t('admin.site.save')}
              </button>
              {status(message)}
            </div>
          </form>
          <div className="pt-4 border-t border-hairline flex items-center gap-3 flex-wrap">
            <button type="button" onClick={sendTest} disabled={testing} className={BTN_SM_ALT}>
              {testing ? t('admin.email.testSending') : t('admin.email.test')}
            </button>
            {status(testMessage)}
          </div>
          <p className="text-xs text-text-secondary">{t('admin.email.testHint')}</p>
        </div>
      )}
    </Card>
  )
}

/** A failed backup request's reason: the server sends `{ code, message }`. */
function backupError(err, t, fallback, scope = 'auto') {
  const detail = err?.response?.data?.detail
  if (detail?.code) return t(`admin.backup.${scope}.errors.${detail.code}`, { message: detail.message })
  return typeof detail === 'string' ? detail : fallback
}

const BACKUP_FORM_KEYS = ['enabled', 'interval_hours', 'keep', 'dir']
const pickBackupForm = (status) => Object.fromEntries(BACKUP_FORM_KEYS.map((k) => [k, status[k]]))

function BackupStatus({ status, now }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  if (!status.enabled) {
    return <p className="text-sm text-text-secondary">{t('admin.backup.auto.off')}</p>
  }
  if (!status.last_success_at) {
    return <p className="text-sm text-text-secondary">{t('admin.backup.auto.noneYet')}</p>
  }
  const last = parseServerTime(status.last_success_at)
  const next = new Date(last.getTime() + status.interval_hours * 3600 * 1000)
  const sinceLast = now - last.getTime() < 60 * 1000
    ? t('admin.backup.auto.justNow')
    : relativeTime(last, lang, now)
  return (
    <p className="text-sm text-text-secondary">
      <span className="text-text font-medium">
        {t('admin.backup.auto.lastSuccess', { relative: sinceLast })}
      </span>
      <span className="block sm:inline sm:ml-3">
        {next.getTime() > now
          ? t('admin.backup.auto.next', { relative: relativeTime(next, lang, now) })
          : t('admin.backup.auto.nextSoon')}
      </span>
    </p>
  )
}

function BackupLedger({ backups, freshName, labelledBy }) {
  const { t, i18n } = useTranslation()
  const dateFmt = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'numeric', day: 'numeric' })
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  if (backups.length === 0) {
    return <p className="backup-ledger-empty">{t('admin.backup.auto.empty')}</p>
  }
  return (
    // 可捲動區塊要能用鍵盤聚焦，否則只靠滑鼠才捲得到舊的備份
    <div data-scroll tabIndex={0} role="region" aria-labelledby={labelledBy} className="backup-ledger-scroll max-h-72 overflow-y-auto">
      <ol aria-labelledby={labelledBy} className="backup-ledger">
        {backups.map((b, i) => {
          const at = parseServerTime(b.created_at)
          return (
            <li key={b.name} className={`backup-ledger-row${i === 0 ? ' is-latest' : ''}${b.name === freshName ? ' is-fresh' : ''}`}>
              <span className="backup-ledger-date">{dateFmt.format(at)}</span>
              <span className="backup-ledger-time">{timeFmt.format(at)}</span>
              <span className="backup-ledger-size">{formatBytes(b.size)}</span>
              <a
                href={`/api/backup/auto/files/${encodeURIComponent(b.name)}`}
                download={b.name}
                className="backup-ledger-download"
                aria-label={t('admin.backup.auto.downloadLabel', { date: `${dateFmt.format(at)} ${timeFmt.format(at)}` })}
              >
                {t('admin.backup.auto.download')}
              </a>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function BackupNotes({ status, now }) {
  const { t, i18n } = useTranslation()
  const notes = [
    ...status.warnings.map((w) => ['warning', t(`admin.backup.auto.warnings.${w}`)]),
    ...(status.error ? [['danger', t('admin.backup.auto.lastError', {
      relative: relativeTime(status.error.at, i18n.language, now), message: status.error.message,
    })]] : []),
    ...(status.list_error ? [['danger', t('admin.backup.auto.listError', { message: status.list_error })]] : []),
  ]
  return <BackupNoteList notes={notes} />
}

function BackupNoteList({ notes }) {
  if (notes.length === 0) return null
  return (
    <ul className="space-y-2">
      {notes.map(([tone, text]) => (
        <li key={text} className={`backup-note backup-note-${tone}`}>{text}</li>
      ))}
    </ul>
  )
}

function AutoBackup() {
  const { t } = useTranslation()
  const [status, setStatus] = useState(null)
  // 相對時間以拿到狀態的那一刻為準；render 裡不能讀時鐘
  const [now, setNow] = useState(() => Date.now())
  const [form, setForm] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [saveMessage, setSaveMessage] = useState(null)
  const [dirError, setDirError] = useState(null)
  const [runMessage, setRunMessage] = useState(null)
  const [freshName, setFreshName] = useState(null)

  useEffect(() => {
    api.get('/backup/auto')
      .then((res) => { setStatus(res.data); setNow(Date.now()); setForm(pickBackupForm(res.data)) })
      .catch((err) => setLoadError(backupError(err, t, t('admin.backup.auto.loadFailed'))))
  }, [t])

  if (loadError) return <Notice className="p-3">{loadError}</Notice>
  if (!status) {
    // 先佔住區塊高度，載入完成時下方的手動備份與還原才不會被往下推
    return <div className="min-h-72" aria-busy="true" aria-label={t('common.loading')} />
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setSaveMessage(null)
    setDirError(null)
    try {
      const res = await api.put('/backup/auto', {
        enabled: form.enabled,
        interval_hours: Number(form.interval_hours),
        keep: Number(form.keep),
        dir: form.dir.trim(),
      })
      setStatus(res.data)
      setNow(Date.now())
      setForm(pickBackupForm(res.data))
      setSaveMessage({ type: 'success', text: t('admin.backup.auto.saved') })
    } catch (err) {
      const text = backupError(err, t, t('admin.backup.auto.saveFailed'))
      if (err?.response?.data?.detail?.code?.startsWith('dir_')) setDirError(text)
      else setSaveMessage({ type: 'error', text })
    } finally {
      setSaving(false)
    }
  }

  const handleRun = async () => {
    setRunning(true)
    setRunMessage(null)
    try {
      const res = await api.post('/backup/auto/run')
      setStatus(res.data)
      setNow(Date.now())
      setFreshName(res.data.backups[0]?.name ?? null)
      setRunMessage({ type: 'success', text: t('admin.backup.auto.ran') })
    } catch (err) {
      setRunMessage({ type: 'error', text: backupError(err, t, t('admin.backup.auto.runFailed')) })
    } finally {
      setRunning(false)
    }
  }

  const busy = running || status.running
  const number = (key, min, max, label) => (
    <input
      type="number"
      min={min}
      max={max}
      required
      aria-label={label}
      value={form[key]}
      onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
      className={`w-16 mx-1 !px-2 text-center tabular-nums ${INPUT}`}
    />
  )
  const messageClass = (m) => (m.type === 'success' ? 'text-sm text-green-700 dark:text-green-400' : 'text-sm text-red-600 dark:text-red-400')
  const messageRole = (m) => (m.type === 'success' ? 'status' : 'alert')
  const dropping = status.backups.length - Number(form.keep)

  return (
    <section aria-labelledby="auto-backup-title" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id="auto-backup-title" className="backup-heading">{t('admin.backup.auto.title')}</h3>
          <BackupStatus status={status} now={now} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={handleRun} disabled={busy} className={BTN}>
            {busy ? t('admin.backup.auto.running') : t('admin.backup.auto.runNow')}
          </button>
          {runMessage && <span role={messageRole(runMessage)} className={messageClass(runMessage)}>{runMessage.text}</span>}
        </div>
      </div>

      <BackupNotes status={status} now={now} />

      <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <form onSubmit={handleSave} className="space-y-4">
          <label className="flex items-center gap-2 text-sm font-medium text-text">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            {t('admin.backup.auto.enabled')}
          </label>
          <p className="text-sm text-text leading-loose">
            <Trans
              i18nKey="admin.backup.auto.schedule"
              components={[
                number('interval_hours', 1, 720, t('admin.backup.auto.intervalLabel')),
                number('keep', 1, 100, t('admin.backup.auto.keepLabel')),
              ]}
            />
          </p>
          {Number(form.keep) >= 1 && dropping > 0 && (
            <p className="backup-note backup-note-warning">
              {t('admin.backup.auto.keepDrops', { count: dropping })}
            </p>
          )}
          <div>
            <label htmlFor="backup-dir" className="block text-sm font-medium text-text mb-1">
              {t('admin.backup.auto.dir')}
            </label>
            <input
              id="backup-dir"
              type="text"
              value={form.dir}
              placeholder={status.default_dir}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, dir: e.target.value }))
                setDirError(null)
              }}
              spellCheck={false}
              aria-invalid={dirError ? true : undefined}
              aria-describedby={dirError ? 'backup-dir-error backup-dir-hint' : 'backup-dir-hint'}
              className={`w-full font-mono ${INPUT}${dirError ? ' !border-red-500' : ''}`}
            />
            {dirError && (
              <p id="backup-dir-error" role="alert" className="text-sm text-red-600 dark:text-red-400 mt-1">{dirError}</p>
            )}
            <p id="backup-dir-hint" className="text-xs text-text-secondary mt-1">
              {t('admin.backup.auto.dirHint')}
              <code className="block font-mono [overflow-wrap:anywhere]">{status.default_dir}</code>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={saving} className={`${BTN_SM_ALT} disabled:opacity-50`}>
              {saving ? t('admin.backup.auto.saving') : t('admin.backup.auto.save')}
            </button>
            {saveMessage && <span role={messageRole(saveMessage)} className={messageClass(saveMessage)}>{saveMessage.text}</span>}
          </div>
        </form>
        <div>
          <div className="flex items-baseline justify-between gap-3 mb-2">
            <h4 id="backup-history-title" className="text-sm font-medium text-text">{t('admin.backup.auto.history')}</h4>
            {status.backups.length > 0 && (
              <span className="text-xs text-text-secondary tabular-nums">
                {t('admin.backup.auto.historyCount', { count: status.backups.length })}
              </span>
            )}
          </div>
          <BackupLedger backups={status.backups} freshName={freshName} labelledBy="backup-history-title" />
        </div>
      </div>
    </section>
  )
}

const GIT_FORM_KEYS = ['enabled', 'interval_hours', 'remote', 'branch']
// token 欄位一律從空白開始：已存的 token 不會回傳，留空代表沿用
const pickGitForm = (status) => ({ ...Object.fromEntries(GIT_FORM_KEYS.map((k) => [k, status[k]])), token: '' })
const GIT_FIELD_OF_ERROR = { remote_invalid: 'remote', remote_required: 'remote', branch_invalid: 'branch' }
const SHORT_COMMIT = 7

/** 儲存庫給人看的樣子：拿掉協定與帳號，只留主機和路徑 */
function repoLabel(remote) {
  try {
    const url = new URL(remote)
    return `${url.host}${url.pathname}`
  } catch {
    return remote
  }
}

function GitBackupStatus({ status, now }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  if (!status.remote) {
    return <p className="text-sm text-text-secondary">{t('admin.backup.git.notConnected')}</p>
  }
  const last = parseServerTime(status.last_success_at)
  let upcoming = t('admin.backup.git.off')
  if (status.enabled) {
    const next = last && new Date(last.getTime() + status.interval_hours * 3600 * 1000)
    upcoming = next && next.getTime() > now
      ? t('admin.backup.git.next', { relative: relativeTime(next, lang, now) })
      : t('admin.backup.git.nextSoon')
  }
  return (
    <p className="text-sm text-text-secondary">
      <span className="text-text font-medium">
        {last
          ? t('admin.backup.git.lastSuccess', {
            relative: now - last.getTime() < 60 * 1000 ? t('admin.backup.auto.justNow') : relativeTime(last, lang, now),
          })
          : t('admin.backup.git.neverPushed')}
      </span>
      <span className="block sm:inline sm:ml-3">{upcoming}</span>
    </p>
  )
}

function GitPushReceipt({ status, fresh }) {
  const { t } = useTranslation()
  if (!status.last_commit) {
    return <p className="git-receipt-empty">{t('admin.backup.git.nothingPushed')}</p>
  }
  return (
    <div className="git-receipt">
      <span
        // 換 key 讓新的 commit 重新蓋一次章
        key={status.last_commit}
        title={status.last_commit}
        className={`stamp-label git-stamp${fresh ? ' is-fresh' : ''}`}
      >
        {status.last_commit.slice(0, SHORT_COMMIT)}
      </span>
      <p className="git-receipt-where">
        <Trans
          i18nKey="admin.backup.git.pushedTo"
          values={{ branch: status.branch, repo: repoLabel(status.remote) }}
          components={[<code key="branch" className="git-branch" />, <span key="repo" className="git-repo" />]}
        />
      </p>
    </div>
  )
}

function GitRestoreSteps() {
  const { t } = useTranslation()
  return (
    <div>
      <h4 id="git-restore-title" className="text-sm font-medium text-text mb-2">{t('admin.backup.git.restoreTitle')}</h4>
      <ol aria-labelledby="git-restore-title" className="git-steps">
        {/* 每步包一層 span：li 是兩欄格線，句子裡的 code 不能自己佔一格 */}
        <li><span>{t('admin.backup.git.restoreClone')}</span></li>
        <li>
          <span>
            <Trans i18nKey="admin.backup.git.restoreRun" components={[<code key="cmd" className="git-command" />]} />
          </span>
        </li>
        <li><span>{t('admin.backup.git.restoreUpload')}</span></li>
      </ol>
    </div>
  )
}

function GitBackup() {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState(null)
  // 相對時間以拿到狀態的那一刻為準；render 裡不能讀時鐘
  const [now, setNow] = useState(() => Date.now())
  const [form, setForm] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [saveMessage, setSaveMessage] = useState(null)
  const [fieldError, setFieldError] = useState(null)
  const [runMessage, setRunMessage] = useState(null)
  const [freshCommit, setFreshCommit] = useState(null)

  const applyStatus = (data) => {
    setStatus(data)
    setNow(Date.now())
    setForm(pickGitForm(data))
  }

  useEffect(() => {
    api.get('/backup/git')
      .then((res) => applyStatus(res.data))
      .catch((err) => setLoadError(backupError(err, t, t('admin.backup.git.loadFailed'), 'git')))
  }, [t])

  if (loadError) return <Notice className="p-3">{loadError}</Notice>
  if (!status) return <div className="min-h-72" aria-busy="true" aria-label={t('common.loading')} />

  const saveSettings = async (body, successText) => {
    setSaving(true)
    setSaveMessage(null)
    setFieldError(null)
    try {
      const res = await api.put('/backup/git', body)
      applyStatus(res.data)
      setSaveMessage({ type: 'success', text: successText })
    } catch (err) {
      const text = backupError(err, t, t('admin.backup.git.saveFailed'), 'git')
      const field = GIT_FIELD_OF_ERROR[err?.response?.data?.detail?.code]
      if (field) setFieldError({ field, text })
      else setSaveMessage({ type: 'error', text })
    } finally {
      setSaving(false)
    }
  }

  const handleSave = (e) => {
    e.preventDefault()
    const token = form.token.trim()
    saveSettings({
      enabled: form.enabled,
      interval_hours: Number(form.interval_hours),
      remote: form.remote.trim(),
      branch: form.branch.trim(),
      ...(token ? { token } : {}),
    }, t('admin.backup.git.saved'))
  }

  const handleRun = async () => {
    setRunning(true)
    setRunMessage(null)
    try {
      const res = await api.post('/backup/git/run')
      setStatus(res.data)
      setNow(Date.now())
      setFreshCommit(res.data.last_commit)
      setRunMessage({ type: 'success', text: t('admin.backup.git.ran') })
    } catch (err) {
      setRunMessage({ type: 'error', text: backupError(err, t, t('admin.backup.git.runFailed'), 'git') })
    } finally {
      setRunning(false)
    }
  }

  const busy = running || status.running
  const setField = (key) => (e) => {
    const { value } = e.target
    setForm((prev) => ({ ...prev, [key]: value }))
    if (fieldError?.field === key) setFieldError(null)
  }
  const fieldProps = (key) => {
    const invalid = fieldError?.field === key
    return {
      id: `git-${key}`,
      value: form[key],
      onChange: setField(key),
      spellCheck: false,
      autoComplete: 'off',
      'aria-invalid': invalid ? true : undefined,
      'aria-describedby': invalid ? `git-${key}-error git-${key}-hint` : `git-${key}-hint`,
      className: `w-full font-mono ${INPUT}${invalid ? ' !border-red-500' : ''}`,
    }
  }
  const fieldErrorText = (key) => fieldError?.field === key && (
    <p id={`git-${key}-error`} role="alert" className="text-sm text-red-600 dark:text-red-400 mt-1">{fieldError.text}</p>
  )
  const label = (key) => (
    <label htmlFor={`git-${key}`} className="block text-sm font-medium text-text mb-1">
      {t(`admin.backup.git.${key}`)}
    </label>
  )
  const messageClass = (m) => (m.type === 'success' ? 'text-sm text-green-700 dark:text-green-400' : 'text-sm text-red-600 dark:text-red-400')
  const messageRole = (m) => (m.type === 'success' ? 'status' : 'alert')
  const notes = [
    ...status.warnings.map((w) => ['warning', t(`admin.backup.git.warnings.${w}`)]),
    ...(status.error ? [['danger', t('admin.backup.git.lastError', {
      relative: relativeTime(status.error.at, i18n.language, now), message: status.error.message,
    })]] : []),
  ]

  return (
    <section aria-labelledby="git-backup-title" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id="git-backup-title" className="backup-heading">{t('admin.backup.git.title')}</h3>
          <GitBackupStatus status={status} now={now} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={handleRun} disabled={busy || !status.remote} className={BTN}>
            {busy ? t('admin.backup.git.running') : t('admin.backup.git.runNow')}
          </button>
          {runMessage && <span role={messageRole(runMessage)} className={messageClass(runMessage)}>{runMessage.text}</span>}
        </div>
      </div>

      <BackupNoteList notes={notes} />

      <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <form onSubmit={handleSave} className="space-y-4">
          <label className="flex items-center gap-2 text-sm font-medium text-text">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            {t('admin.backup.git.enabled')}
          </label>
          <p className="text-sm text-text leading-loose">
            <Trans
              i18nKey="admin.backup.git.schedule"
              components={[
                <input
                  key="interval"
                  type="number"
                  min={1}
                  max={720}
                  required
                  aria-label={t('admin.backup.git.intervalLabel')}
                  value={form.interval_hours}
                  onChange={setField('interval_hours')}
                  className={`w-16 mx-1 !px-2 text-center tabular-nums ${INPUT}`}
                />,
              ]}
            />
          </p>
          <div>
            {label('remote')}
            <input type="text" inputMode="url" placeholder="https://github.com/team/wiki-backup.git" {...fieldProps('remote')} />
            {fieldErrorText('remote')}
            <p id="git-remote-hint" className="text-xs text-text-secondary mt-1">{t('admin.backup.git.remoteHint')}</p>
          </div>
          <div>
            {label('branch')}
            <input type="text" {...fieldProps('branch')} />
            {fieldErrorText('branch')}
            <p id="git-branch-hint" className="text-xs text-text-secondary mt-1">{t('admin.backup.git.branchHint')}</p>
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-3">
              {label('token')}
              {status.token_set && (
                <button
                  type="button"
                  onClick={() => saveSettings({ token: '' }, t('admin.backup.git.tokenRemoved'))}
                  disabled={saving}
                  className="git-token-remove"
                >
                  {t('admin.backup.git.removeToken')}
                </button>
              )}
            </div>
            <PasswordInput
              id="git-token"
              value={form.token}
              onChange={setField('token')}
              autoComplete="new-password"
              spellCheck={false}
              placeholder={status.token_set ? t('admin.backup.git.tokenSaved') : ''}
              aria-describedby="git-token-hint"
              className={`w-full font-mono ${INPUT}`}
            />
            <p id="git-token-hint" className="text-xs text-text-secondary mt-1">{t('admin.backup.git.tokenHint')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={saving} className={`${BTN_SM_ALT} disabled:opacity-50`}>
              {saving ? t('admin.backup.git.saving') : t('admin.backup.git.save')}
            </button>
            {saveMessage && <span role={messageRole(saveMessage)} className={messageClass(saveMessage)}>{saveMessage.text}</span>}
          </div>
        </form>
        <div className="space-y-6">
          <div>
            <h4 className="text-sm font-medium text-text mb-2">{t('admin.backup.git.latest')}</h4>
            <GitPushReceipt status={status} fresh={freshCommit === status.last_commit} />
          </div>
          <GitRestoreSteps />
        </div>
      </div>
    </section>
  )
}

const SYNC_FIELD_OF_ERROR = {
  name_required: 'name',
  remote_invalid: 'remote',
  remote_required: 'remote',
  branch_invalid: 'branch',
  target_exists: 'branch',
  scope_page_missing: 'scope_slug',
}
const NEW_SYNC_TARGET = {
  name: '', scope_kind: 'subtree', scope_slug: '', remote: '', branch: 'main', enabled: false, interval_hours: 24,
}

const syncError = (err, t, fallback) => backupError(err, t, fallback, 'sync')

/** 最新狀態蓋成一枚章：推送成功是 commit 短碼，失敗和還沒推過各有自己的章 */
function SyncStamp({ target, fresh }) {
  const { t } = useTranslation()
  if (target.error) {
    return <span className="stamp-label sync-stamp sync-stamp-failed">{t('admin.backup.sync.stampFailed')}</span>
  }
  if (!target.last_commit) {
    return <span className="sync-stamp sync-stamp-none">{t('admin.backup.sync.stampNone')}</span>
  }
  return (
    <span
      // 換 key 讓新的 commit 重新蓋一次章
      key={target.last_commit}
      title={target.last_commit}
      className={`stamp-label git-stamp sync-stamp${fresh ? ' is-fresh' : ''}`}
    >
      {target.last_commit.slice(0, SHORT_COMMIT)}
    </span>
  )
}

function SyncTargetNotes({ target, now }) {
  const { t, i18n } = useTranslation()
  const notes = [
    ...(target.error ? [['danger', t('admin.backup.sync.lastError', {
      relative: relativeTime(target.error.at, i18n.language, now), message: target.error.message,
    })]] : []),
    ...target.warnings.map((w) => [
      w === 'scope_missing' ? 'danger' : 'warning',
      w === 'insecure_remote' ? t('admin.backup.git.warnings.insecure_remote') : t(`admin.backup.sync.warnings.${w}`),
    ]),
  ]
  return (
    <>
      <BackupNoteList notes={notes} />
      {target.skipped.length > 0 && (
        <div className="backup-note backup-note-warning">
          <p>{t('admin.backup.sync.skipped', { count: target.skipped.length })}</p>
          <ul className="sync-skipped" lang={i18n.language}>
            {target.skipped.map((p) => <li key={p.slug}>{p.title}</li>)}
          </ul>
        </div>
      )}
    </>
  )
}

function SyncTargetForm({ target, tree, onSaved, onCancel, onRemoved, onRebuilt }) {
  const { t } = useTranslation()
  const isNew = !target
  const [form, setForm] = useState(() => (isNew
    ? NEW_SYNC_TARGET
    : { ...target, scope_slug: target.scope_slug || '' }))
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const idPrefix = `sync-${target?.id ?? 'new'}`
  const pages = flattenTree(tree)
  const nameRef = useRef(null)

  // 表單在按鈕下方展開，焦點跟過去，鍵盤和報讀器使用者才知道表單已經打開
  useEffect(() => { nameRef.current?.focus() }, [])

  const set = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    if (fieldError?.field === key) setFieldError(null)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)
    setFieldError(null)
    setFormError(null)
    const body = {
      name: form.name.trim(),
      scope_kind: form.scope_kind,
      scope_slug: form.scope_kind === 'subtree' ? form.scope_slug : null,
      remote: form.remote.trim(),
      branch: form.branch.trim(),
      ...(token.trim() ? { token: token.trim() } : {}),
      enabled: form.enabled,
      interval_hours: Number(form.interval_hours),
    }
    try {
      const res = isNew ? await api.post('/sync-targets', body) : await api.put(`/sync-targets/${target.id}`, body)
      onSaved(res.data, isNew)
    } catch (err) {
      const text = syncError(err, t, t('admin.backup.sync.saveFailed'))
      const field = SYNC_FIELD_OF_ERROR[err?.response?.data?.detail?.code]
      if (field) setFieldError({ field, text })
      else setFormError(text)
    } finally {
      setSaving(false)
    }
  }

  const confirmAction = async () => {
    setConfirmBusy(true)
    try {
      if (confirming === 'rebuild') {
        const res = await api.post(`/sync-targets/${target.id}/rebuild`)
        setConfirming(null)
        onRebuilt(res.data)
      } else {
        await api.delete(`/sync-targets/${target.id}`)
        setConfirming(null)
        onRemoved(target.id)
      }
    } catch (err) {
      setConfirming(null)
      setFormError(syncError(err, t, t('admin.backup.sync.saveFailed')))
    } finally {
      setConfirmBusy(false)
    }
  }

  const invalid = (key) => fieldError?.field === key
  const described = (key, hint = true) => [invalid(key) && `${idPrefix}-${key}-error`, hint && `${idPrefix}-${key}-hint`]
    .filter(Boolean).join(' ') || undefined
  const errorText = (key) => invalid(key) && (
    <p id={`${idPrefix}-${key}-error`} role="alert" className="text-sm text-red-600 dark:text-red-400 mt-1">{fieldError.text}</p>
  )
  const textField = (key, { hint = true, mono = true, ...props } = {}) => (
    <div>
      <label htmlFor={`${idPrefix}-${key}`} className="block text-sm font-medium text-text mb-1">
        {t(`admin.backup.sync.${key}`)}
      </label>
      <input
        id={`${idPrefix}-${key}`}
        type="text"
        value={form[key]}
        onChange={(e) => set(key, e.target.value)}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid(key) ? true : undefined}
        aria-describedby={described(key, hint)}
        className={`w-full ${mono ? 'font-mono ' : ''}${INPUT}${invalid(key) ? ' !border-red-500' : ''}`}
        {...props}
      />
      {errorText(key)}
      {hint && <p id={`${idPrefix}-${key}-hint`} className="text-xs text-text-secondary mt-1">{t(`admin.backup.sync.${key}Hint`)}</p>}
    </div>
  )
  const name = form.name.trim() || target?.name

  return (
    <>
    <form
      onSubmit={handleSubmit}
      aria-label={isNew ? t('admin.backup.sync.newTitle') : t('admin.backup.sync.editTitle', { name: target.name })}
      className="sync-form"
    >
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        <div className="space-y-4">
          {textField('name', { mono: false, maxLength: 100, ref: nameRef })}
          <fieldset>
            <legend className="block text-sm font-medium text-text mb-2">{t('admin.backup.sync.scope')}</legend>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-text">
                <input
                  type="radio"
                  name={`${idPrefix}-scope`}
                  checked={form.scope_kind === 'subtree'}
                  onChange={() => set('scope_kind', 'subtree')}
                />
                {t('admin.backup.sync.scopeSubtreeOption')}
              </label>
              {form.scope_kind === 'subtree' && (
                <div className="pl-6">
                  <label htmlFor={`${idPrefix}-scope_slug`} className="sr-only">{t('admin.backup.sync.scopePage')}</label>
                  <select
                    id={`${idPrefix}-scope_slug`}
                    value={form.scope_slug}
                    onChange={(e) => set('scope_slug', e.target.value)}
                    aria-invalid={invalid('scope_slug') ? true : undefined}
                    aria-describedby={described('scope_slug', false)}
                    className={`w-full ${INPUT}${invalid('scope_slug') ? ' !border-red-500' : ''}`}
                  >
                    <option value="">{t('admin.backup.sync.scopePagePlaceholder')}</option>
                    {pages.map((p) => (
                      <option key={p.slug} value={p.slug}>{`${' '.repeat(p.depth)}${p.title}`}</option>
                    ))}
                  </select>
                  {errorText('scope_slug')}
                </div>
              )}
              <label className="flex items-center gap-2 text-sm text-text">
                <input
                  type="radio"
                  name={`${idPrefix}-scope`}
                  checked={form.scope_kind === 'public'}
                  onChange={() => set('scope_kind', 'public')}
                />
                {t('admin.backup.sync.scopePublicOption')}
              </label>
            </div>
            <p className="text-xs text-text-secondary mt-2">{t('admin.backup.sync.scopeHint')}</p>
          </fieldset>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium text-text">
              <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
              {t('admin.backup.sync.enabled')}
            </label>
            <p className="text-sm text-text leading-loose">
              <Trans
                i18nKey="admin.backup.sync.schedule"
                components={[
                  <input
                    key="interval"
                    type="number"
                    min={1}
                    max={720}
                    required
                    aria-label={t('admin.backup.sync.intervalLabel')}
                    value={form.interval_hours}
                    onChange={(e) => set('interval_hours', e.target.value)}
                    className={`w-16 mx-1 !px-2 text-center tabular-nums ${INPUT}`}
                  />,
                ]}
              />
            </p>
          </div>
        </div>
        <div className="space-y-4">
          {textField('remote', { inputMode: 'url', placeholder: 'https://github.com/team/wiki-mirror.git' })}
          {textField('branch')}
          <div>
            <label htmlFor={`${idPrefix}-token`} className="block text-sm font-medium text-text mb-1">
              {t('admin.backup.sync.token')}
            </label>
            <PasswordInput
              id={`${idPrefix}-token`}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="new-password"
              spellCheck={false}
              placeholder={target?.token_set ? t('admin.backup.sync.tokenSaved') : ''}
              aria-describedby={`${idPrefix}-token-hint`}
              className={`w-full font-mono ${INPUT}`}
            />
            <p id={`${idPrefix}-token-hint`} className="text-xs text-text-secondary mt-1">{t('admin.backup.sync.tokenHint')}</p>
          </div>
        </div>
      </div>

      {formError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{formError}</p>}

      <div className="sync-form-actions">
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={saving} className={`${BTN_SM} disabled:opacity-50`}>
            {saving ? t('admin.backup.sync.saving') : t('admin.backup.sync.save')}
          </button>
          <button type="button" onClick={onCancel} className={BTN_SM_ALT}>{t('admin.backup.sync.cancel')}</button>
        </div>
        {!isNew && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <button
              type="button"
              onClick={() => setConfirming('rebuild')}
              disabled={!target.last_commit}
              className="sync-danger-link"
            >
              {t('admin.backup.sync.rebuild')}
            </button>
            <button type="button" onClick={() => setConfirming('delete')} className="sync-danger-link">
              {t('admin.backup.sync.delete')}
            </button>
          </div>
        )}
      </div>
    </form>

      {!isNew && (
        <ConfirmDialog
          open={confirming !== null}
          variant="danger"
          busy={confirmBusy}
          title={confirming === 'rebuild'
            ? t('admin.backup.sync.rebuildTitle', { name })
            : t('admin.backup.sync.deleteTitle', { name })}
          description={confirming === 'rebuild' ? t('admin.backup.sync.rebuildBody') : t('admin.backup.sync.deleteBody')}
          confirmLabel={confirming === 'rebuild' ? t('admin.backup.sync.rebuild') : t('admin.backup.sync.delete')}
          onConfirm={confirmAction}
          onCancel={() => setConfirming(null)}
        />
      )}
    </>
  )
}

function SyncTargetRow({ target, now, editing, tree, onEdit, onCancel, onChanged, onSaved, onRemoved, onRebuilt, refresh }) {
  const { t, i18n } = useTranslation()
  const [running, setRunning] = useState(false)
  const [runMessage, setRunMessage] = useState(null)
  const [freshCommit, setFreshCommit] = useState(null)
  const nameId = `sync-target-${target.id}-name`
  const busy = running || target.running
  const editRef = useRef(null)
  const wasEditing = useRef(editing)

  // 表單收起後把焦點還給打開它的按鈕，不讓焦點掉回頁首
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const handleRun = async () => {
    setRunning(true)
    setRunMessage(null)
    try {
      const res = await api.post(`/sync-targets/${target.id}/run`)
      onChanged(res.data)
      setFreshCommit(res.data.last_commit)
      setRunMessage({ type: 'success', text: t('admin.backup.sync.ran') })
    } catch (err) {
      setRunMessage({ type: 'error', text: syncError(err, t, t('admin.backup.sync.runFailed')) })
      refresh()
    } finally {
      setRunning(false)
    }
  }

  const scope = target.scope_kind === 'subtree'
    ? t('admin.backup.sync.scopeSubtree', { title: target.scope_title ?? target.scope_slug, count: target.exported_count })
    : t('admin.backup.sync.scopePublic', { count: target.exported_count })
  const last = target.last_success_at
    ? t('admin.backup.sync.lastSuccess', {
      relative: now - parseServerTime(target.last_success_at)?.getTime() < 60 * 1000
        ? t('admin.backup.auto.justNow')
        : relativeTime(target.last_success_at, i18n.language, now),
    })
    : t('admin.backup.sync.neverPushed')
  const schedule = target.enabled
    ? t('admin.backup.sync.every', { count: target.interval_hours })
    : t('admin.backup.sync.byHand')

  return (
    <li aria-labelledby={nameId} className={`sync-row${editing ? ' is-editing' : ''}`}>
      <div className="sync-row-head">
        <div className="sync-row-main">
          <h4 id={nameId} className="sync-name">{target.name}</h4>
          <p className="sync-scope">{scope}</p>
          <p className="sync-where">
            <Trans
              i18nKey="admin.backup.sync.pushedTo"
              values={{ branch: target.branch, repo: repoLabel(target.remote) }}
              components={[<code key="branch" className="git-branch" />, <span key="repo" className="git-repo" />]}
            />
          </p>
          <p className="sync-when">{t('admin.backup.sync.when', { schedule, last })}</p>
        </div>
        <div className="sync-row-side">
          <SyncStamp target={target} fresh={freshCommit === target.last_commit} />
          <div className="sync-actions">
            <button type="button" onClick={handleRun} disabled={busy} className={`${BTN_SM_ALT} disabled:opacity-50`}>
              {busy ? t('admin.backup.sync.running') : t('admin.backup.sync.runNow')}
            </button>
            <button
              ref={editRef}
              type="button"
              onClick={editing ? onCancel : onEdit}
              aria-expanded={editing}
              className="sync-edit"
            >
              {t('admin.backup.sync.edit')}
            </button>
          </div>
          {runMessage && (
            <span
              role={runMessage.type === 'success' ? 'status' : 'alert'}
              className={runMessage.type === 'success'
                ? 'text-sm text-green-700 dark:text-green-400'
                : 'text-sm text-red-600 dark:text-red-400 text-right'}
            >
              {runMessage.text}
            </span>
          )}
        </div>
        <div className="sync-notes">
          <SyncTargetNotes target={target} now={now} />
        </div>
      </div>
      {editing && (
        <SyncTargetForm
          target={target}
          tree={tree}
          onSaved={onSaved}
          onCancel={onCancel}
          onRemoved={onRemoved}
          onRebuilt={onRebuilt}
        />
      )}
    </li>
  )
}

function SyncTargets() {
  const { t } = useTranslation()
  // 頁面樹由 Layout 載入到共用的 store，這裡直接讀
  const tree = usePages((s) => s.tree)
  const [targets, setTargets] = useState(null)
  // 相對時間以拿到狀態的那一刻為準；render 裡不能讀時鐘
  const [now, setNow] = useState(() => Date.now())
  const [loadError, setLoadError] = useState(null)
  const [editing, setEditing] = useState(null)
  const [message, setMessage] = useState(null)
  const addRef = useRef(null)
  const focusAdd = useRef(false)

  // 新增表單收起、或刪掉的那一列消失時，焦點回到「新增同步目標」
  useEffect(() => {
    if (focusAdd.current && editing === null) {
      focusAdd.current = false
      addRef.current?.focus()
    }
  }, [editing, targets])

  const refresh = () => api.get('/sync-targets')
    .then((res) => { setTargets(res.data); setNow(Date.now()) })
    .catch((err) => setLoadError(syncError(err, t, t('admin.backup.sync.loadFailed'))))

  useEffect(() => {
    api.get('/sync-targets')
      .then((res) => { setTargets(res.data); setNow(Date.now()) })
      .catch((err) => setLoadError(syncError(err, t, t('admin.backup.sync.loadFailed'))))
  }, [t])

  if (loadError) return <Notice className="p-3">{loadError}</Notice>
  if (!targets) return <div className="min-h-40" aria-busy="true" aria-label={t('common.loading')} />

  const replace = (updated) => {
    setTargets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
    setNow(Date.now())
  }
  const done = (text) => {
    setEditing(null)
    setMessage(text)
  }
  const handleSaved = (saved, isNew) => {
    focusAdd.current = isNew
    if (isNew) setTargets((prev) => [...prev, saved])
    else replace(saved)
    done(isNew ? t('admin.backup.sync.added') : t('admin.backup.sync.saved'))
  }
  const handleRemoved = (id) => {
    focusAdd.current = true
    setTargets((prev) => prev.filter((x) => x.id !== id))
    done(t('admin.backup.sync.deleted'))
  }
  const handleRebuilt = (rebuilt) => {
    replace(rebuilt)
    done(t('admin.backup.sync.rebuilt'))
  }

  return (
    <section aria-labelledby="sync-targets-title" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <h3 id="sync-targets-title" className="backup-heading">{t('admin.backup.sync.title')}</h3>
          <p className="text-sm text-text-secondary">{t('admin.backup.sync.intro')}</p>
        </div>
        <button
          ref={addRef}
          type="button"
          onClick={() => { setEditing('new'); setMessage(null) }}
          disabled={editing === 'new'}
          className={`${BTN} shrink-0`}
        >
          {t('admin.backup.sync.add')}
        </button>
      </div>

      {message && <p role="status" className="text-sm text-green-700 dark:text-green-400">{message}</p>}

      {editing === 'new' && (
        <SyncTargetForm
          tree={tree}
          onSaved={handleSaved}
          onCancel={() => { focusAdd.current = true; setEditing(null) }}
          onRemoved={handleRemoved}
          onRebuilt={handleRebuilt}
        />
      )}

      {targets.length === 0 ? (
        editing !== 'new' && <p className="sync-empty">{t('admin.backup.sync.empty')}</p>
      ) : (
        <ul className="sync-ledger">
          {targets.map((target) => (
            <SyncTargetRow
              key={target.id}
              target={target}
              now={now}
              tree={tree}
              editing={editing === target.id}
              onEdit={() => { setEditing(target.id); setMessage(null) }}
              onCancel={() => setEditing(null)}
              onChanged={replace}
              onSaved={handleSaved}
              onRemoved={handleRemoved}
              onRebuilt={handleRebuilt}
              refresh={refresh}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function BackupSection() {
  const { t } = useTranslation()
  const [restoring, setRestoring] = useState(false)
  const [message, setMessage] = useState(null)
  const fileRef = useRef(null)

  const handleRestore = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    if (!(await askConfirm({ title: t('admin.backup.confirmReplace'), confirmLabel: t('admin.backup.restoreBtn'), variant: 'danger' }))) return

    setRestoring(true)
    setMessage(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      await api.post('/backup/restore', formData)
      setMessage({ type: 'success', text: t('admin.backup.restoreSuccess') })
      setTimeout(() => window.location.reload(), 1500)
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.backup.restoreFailed')) })
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Card title={t('admin.backup.title')}>
      <AutoBackup />
      <div className="mt-6 pt-6 border-t border-hairline">
        <GitBackup />
      </div>
      <div className="mt-6 pt-6 border-t border-hairline">
        <SyncTargets />
      </div>
      <div className="flex flex-col sm:flex-row gap-4 mt-6 pt-6 border-t border-hairline">
        <div className="flex-1">
          <h3 className="text-sm font-medium text-text mb-2">{t('admin.backup.downloadTitle')}</h3>
          <p className="text-sm text-text-secondary mb-3">{t('admin.backup.downloadHint')}</p>
          <button onClick={() => window.open('/api/backup', '_blank')} className={BTN_SM_ALT}>
            {t('admin.backup.downloadBtn')}
          </button>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-medium text-text mb-2">{t('admin.backup.restoreTitle')}</h3>
          <p className="text-sm text-text-secondary mb-3">{t('admin.backup.restoreHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept=".zip" className="text-sm min-w-0" />
            <button onClick={handleRestore} disabled={restoring} className={`shrink-0 ${BTN_DANGER}`}>
              {restoring ? t('admin.backup.restoring') : t('admin.backup.restoreBtn')}
            </button>
          </div>
        </div>
      </div>
      {message && <Notice type={message.type}>{message.text}</Notice>}
    </Card>
  )
}

const IMPORT_SOURCES = ['auto', 'markdown', 'obsidian', 'hackmd', 'wikijs', 'notion']

function ImportSection() {
  const { t } = useTranslation()
  const tree = usePages((s) => s.tree)
  const fetchTree = usePages((s) => s.fetchTree)
  const [source, setSource] = useState('auto')
  const [parentSlug, setParentSlug] = useState('')
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(null)
  const [report, setReport] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    fetchTree().catch(() => {})
  }, [fetchTree])

  const handleImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setImporting(true)
    setError(null)
    setReport(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('source', source)
      if (parentSlug) formData.append('parent_slug', parentSlug)
      const res = await api.post('/import', formData)
      setReport(res.data)
      if (fileRef.current) fileRef.current.value = ''
      fetchTree().catch(() => {})
    } catch (err) {
      setError(errDetail(err, t('admin.import.failed')))
    } finally {
      setImporting(false)
    }
  }

  const select = (id, label, value, onChange, options) => (
    <div>
      <label className="block text-sm font-medium text-text mb-1" htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`w-full ${INPUT}`}>
        {options}
      </select>
    </div>
  )

  return (
    <Card title={t('admin.import.title')} intro={t('admin.import.intro')}>
      <div className="grid gap-4 sm:grid-cols-2">
        {select('import-source', t('admin.import.source'), source, setSource,
          IMPORT_SOURCES.map((s) => <option key={s} value={s}>{t(`admin.import.sources.${s}`)}</option>))}
        {select('import-parent', t('admin.import.parent'), parentSlug, setParentSlug, <>
          <option value="">{t('admin.import.parentRoot')}</option>
          {flattenTree(tree).map((p) => (
            <option key={p.slug} value={p.slug}>{`${'\u00a0\u00a0'.repeat(p.depth)}${p.title}`}</option>
          ))}
        </>)}
      </div>
      <p className="text-xs text-text-secondary mt-3">{t('admin.import.hint')}</p>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <input ref={fileRef} type="file" accept=".zip,.md,.markdown" className="text-sm" />
        <button onClick={handleImport} disabled={importing} className={BTN}>
          {importing ? t('admin.import.importing') : t('admin.import.btn')}
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      {report && (
        <Notice type="success">
          <p>{t('admin.import.success', { pages: report.pages_created, media: report.media_imported })}</p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {report.root_pages.map((p) => (
              <li key={p.slug}>
                <Link to={`/page/${p.slug}`} className="underline">{p.title}</Link>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {report && report.warnings.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-text-secondary">
            {t('admin.import.warnings', { count: report.warnings.length + report.warnings_truncated })}
          </summary>
          <ul className="mt-2 max-h-64 overflow-auto space-y-1 text-xs text-text-secondary">
            {report.warnings.map((w, i) => (
              <li key={i}>
                {w.file && <code className="mr-1">{w.file}</code>}
                {w.message}
              </li>
            ))}
            {report.warnings_truncated > 0 && (
              <li>{t('admin.import.moreWarnings', { count: report.warnings_truncated })}</li>
            )}
          </ul>
        </details>
      )}
    </Card>
  )
}

function ExportSection() {
  const { t } = useTranslation()
  return (
    <Card title={t('admin.export.title')}>
      <p className="text-sm text-text-secondary mb-3">{t('admin.export.intro')}</p>
      <button onClick={() => window.open('/api/export/site?format=html', '_blank')} className={BTN}>
        {t('admin.export.btn')}
      </button>
    </Card>
  )
}

const WEBHOOK_EVENTS = ['page.created', 'page.updated', 'page.deleted', 'page.review_due']
const DEFAULT_WEBHOOK_FORM = { name: '', url: '', events: [...WEBHOOK_EVENTS], is_active: true }

function WebhooksSection() {
  const { t } = useTranslation()
  const { data: hooks = [], reload } = useAsync(() => api.get('/webhooks').then(list))
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(DEFAULT_WEBHOOK_FORM)
  const [error, setError] = useState('')

  const resetForm = () => {
    setForm(DEFAULT_WEBHOOK_FORM)
    setShowForm(false)
    setError('')
  }

  const toggleEvent = (ev) => setForm((f) => ({
    ...f,
    events: f.events.includes(ev) ? f.events.filter((e) => e !== ev) : [...f.events, ev],
  }))

  const handleCreate = async (e) => {
    e.preventDefault()
    setError('')
    if (!form.name.trim() || !form.url.trim() || form.events.length === 0) {
      setError(t('admin.webhooks.validation'))
      return
    }
    try {
      await api.post('/webhooks', {
        name: form.name.trim(),
        url: form.url.trim(),
        events: form.events.join(','),
        is_active: form.is_active,
      })
      resetForm()
      reload()
    } catch (err) {
      setError(errDetail(err, t('admin.webhooks.createFailed')))
    }
  }

  const handleToggleActive = (h) => attempt(async () => {
    await api.put(`/webhooks/${h.id}`, { is_active: !isTrue(h.is_active) })
    reload()
  }, t('admin.webhooks.updateFailed'))

  const handleDelete = async (h) => {
    if (!(await askConfirm({ title: t('admin.webhooks.confirmDelete', { name: h.name }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/webhooks/${h.id}`)
      reload()
    }, t('admin.webhooks.deleteFailed'))
  }

  return (
    <Card
      title={t('admin.webhooks.title')}
      intro={t('admin.webhooks.intro')}
      actions={<button onClick={() => setShowForm((s) => !s)} className={BTN_SM}>{t('admin.webhooks.add')}</button>}
    >
      {showForm && (
        <form onSubmit={handleCreate} className="mb-4 p-4 border border-border rounded-lg space-y-3">
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={t('admin.webhooks.namePlaceholder')}
            className={`w-full ${INPUT}`}
          />
          <input
            type="url"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder={t('admin.webhooks.urlPlaceholder')}
            className={`w-full ${INPUT}`}
          />
          <div className="flex flex-wrap gap-3">
            {WEBHOOK_EVENTS.map((ev) => (
              <label key={ev} className="flex items-center gap-1.5 text-sm text-text">
                <input type="checkbox" checked={form.events.includes(ev)} onChange={() => toggleEvent(ev)} />
                {ev}
              </label>
            ))}
          </div>
          {error && <div className="text-sm text-red-500" role="alert">{error}</div>}
          <div className="flex gap-2">
            <button type="submit" className={BTN}>{t('admin.webhooks.create')}</button>
            <button type="button" onClick={resetForm} className="px-4 py-2 text-text-secondary rounded-lg text-sm hover:bg-surface-hover">
              {t('admin.webhooks.cancel')}
            </button>
          </div>
        </form>
      )}

      {hooks.length === 0 ? (
        <div className="text-center py-6 text-text-secondary text-sm">{t('admin.webhooks.empty')}</div>
      ) : (
        <DataTable cols={['name', 'url', 'events', 'status', 'actions'].map((c) => t(`admin.webhooks.col.${c}`))}>
          {hooks.map((h) => {
            const active = isTrue(h.is_active)
            return (
              <tr key={h.id} className="border-b border-border">
                <td className={`${TD} text-text`}>{h.name}</td>
                <td className={`${TD} text-text-secondary max-w-[16rem] truncate`} title={h.url}>{h.url}</td>
                <td className={`${TD} text-text-secondary`}>{h.events}</td>
                <td className={TD}>
                  <Badge ok={active}>{active ? t('admin.webhooks.status.active') : t('admin.webhooks.status.disabled')}</Badge>
                </td>
                <td className={`${TD} text-right whitespace-nowrap`}>
                  <button onClick={() => handleToggleActive(h)} className={LINK_BTN}>
                    {active ? t('admin.webhooks.disable') : t('admin.webhooks.enable')}
                  </button>
                  <button onClick={() => handleDelete(h)} className={DEL_BTN}>{t('admin.webhooks.delete')}</button>
                </td>
              </tr>
            )
          })}
        </DataTable>
      )}
    </Card>
  )
}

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

function UsersSection() {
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

function GroupsSection() {
  const { t } = useTranslation()
  const { groups, fetchGroups, createGroup, deleteGroup, membersByGroup, fetchMembers, addMember, removeMember } = useGroups()
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ name: '', description: '' })
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())
  const [userSearchTerm, setUserSearchTerm] = useState('')
  const [userResults, setUserResults] = useState([])
  const [activeGroupId, setActiveGroupId] = useState(null)

  useEffect(() => { fetchGroups() }, [fetchGroups])

  const handleCreate = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await createGroup(form.name.trim(), form.description.trim())
      setForm({ name: '', description: '' })
      setShowCreate(false)
    } catch (err) {
      setError(errDetail(err, t('admin.groups.createFailed')))
    }
  }

  const handleDelete = async (group) => {
    if (!(await askConfirm({ title: t('admin.groups.confirmDelete', { name: group.name }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(() => deleteGroup(group.id), t('admin.groups.deleteFailed'))
  }

  const setGroupExpanded = (id, open) => {
    // Functional update: expanding B while A's members are still loading must
    // not resurrect the pre-click set and collapse A again.
    setExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const toggle = async (group) => {
    setActiveGroupId(group.id)
    if (expanded.has(group.id)) {
      setGroupExpanded(group.id, false)
      return
    }
    try {
      await fetchMembers(group.id)
    } catch (err) {
      alert(errDetail(err, t('admin.groups.loadMembersFailed')))
      return
    }
    setGroupExpanded(group.id, true)
  }

  const runUserSearch = async (q) => {
    setUserSearchTerm(q)
    if (!q.trim()) {
      setUserResults([])
      return
    }
    try {
      const res = await api.get('/users/search', { params: { q: q.trim(), limit: 10 } })
      setUserResults(res.data || [])
    } catch {
      setUserResults([])
    }
  }

  return (
    <Card
      title={t('admin.groups.title')}
      actions={<button onClick={() => setShowCreate(!showCreate)} className={BTN_SM}>{t('admin.groups.newGroup')}</button>}
    >
      {showCreate && (
        <form onSubmit={handleCreate} className={SUB_FORM}>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              placeholder={t('admin.groups.namePlaceholder')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              className={`flex-1 ${INPUT}`}
            />
            <input
              type="text"
              placeholder={t('admin.groups.descriptionPlaceholder')}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className={`flex-1 ${INPUT}`}
            />
            <button type="submit" className={BTN_GO}>{t('admin.groups.create')}</button>
          </div>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        </form>
      )}

      {groups.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('admin.groups.empty')}</p>
      ) : (
        <div className="space-y-2">
          {groups.map((g) => {
            const members = membersByGroup[g.id] || []
            const active = activeGroupId === g.id
            return (
              <div key={g.id} className="border border-border rounded-lg overflow-hidden">
                <div className="flex items-center px-4 py-2 bg-surface-hover">
                  <button onClick={() => toggle(g)} className="flex-1 text-left text-sm text-text flex items-center gap-2">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-text-secondary">· {t('admin.groups.members', { count: g.member_count })}</span>
                    {g.description && <span className="text-text-secondary italic">— {g.description}</span>}
                  </button>
                  <button onClick={() => handleDelete(g)} className={DEL_BTN}>{t('admin.groups.delete')}</button>
                </div>
                {expanded.has(g.id) && (
                  <div className="px-4 py-3 space-y-3">
                    <div>
                      <div className="text-xs font-semibold text-text-secondary mb-2">{t('admin.groups.membersHeading')}</div>
                      {members.length === 0 ? (
                        <p className="text-sm text-text-secondary">{t('admin.groups.noMembers')}</p>
                      ) : (
                        <ul className="space-y-1">
                          {members.map((m) => (
                            <li key={m.id} className="flex items-center justify-between text-sm">
                              <span className="text-text"><PersonName person={m} /></span>
                              <button
                                onClick={() => attempt(() => removeMember(g.id, m.id), t('admin.groups.removeFailed'))}
                                className="text-xs text-red-500 hover:text-red-700"
                              >
                                {t('admin.groups.remove')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-text-secondary mb-2">{t('admin.groups.addMember')}</div>
                      <input
                        type="text"
                        placeholder={t('admin.groups.searchUsers')}
                        value={active ? userSearchTerm : ''}
                        onFocus={() => { setActiveGroupId(g.id); setUserResults([]) }}
                        onChange={(e) => runUserSearch(e.target.value)}
                        className={`w-full ${INPUT}`}
                      />
                      {active && userResults.length > 0 && (
                        <ul className="mt-2 border border-border rounded-lg divide-y divide-border">
                          {userResults.map((u) => {
                            const alreadyMember = members.some((m) => m.id === u.id)
                            return (
                              <li key={u.id} className="flex items-center justify-between px-3 py-2 text-sm">
                                <span className="text-text">
                                  <PersonName person={u} />
                                  <span className="ml-2 text-xs text-text-secondary">[{u.role}]</span>
                                </span>
                                <button
                                  disabled={alreadyMember}
                                  onClick={() => attempt(() => addMember(g.id, u.id), t('admin.groups.addFailed'))}
                                  className="text-xs text-primary disabled:text-text-secondary"
                                >
                                  {alreadyMember ? t('admin.groups.alreadyMember') : t('admin.groups.add')}
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

/* Library table: rows that are referenced by pages can be expanded to list
   them, and only unreferenced rows can be deleted. */
const LIBRARY = {
  media: {
    endpoint: '/media',
    cols: ['preview', 'file', 'size', 'usedBy', 'uploaded', 'actions'],
    nameOf: (m) => m.original_name,
    snippet: (m) => {
      const label = (m.original_name || '').replace(/[[\]()]/g, '')
      return m.mime_type?.startsWith('image/') ? `![${label}](${m.url})` : `[${label}](${m.url})`
    },
    summary: (items, unused) => ({ count: items.length, size: formatBytes(items.reduce((s, m) => s + (m.size_bytes || 0), 0)), unused }),
  },
}

function LibraryCells({ item, select }) {
  const { t } = useTranslation()
  return <>
    <td className={TD}>
      <div className="flex items-center gap-2">
        {select}
        {item.mime_type?.startsWith('image/') ? (
          <a href={item.url} target="_blank" rel="noreferrer">
            <img src={item.url} alt={item.original_name} className="h-10 w-10 object-cover rounded border border-border" />
          </a>
        ) : (
          <a href={item.url} target="_blank" rel="noreferrer" className="text-text-secondary text-xs">
            {item.mime_type || t('admin.media.fileFallback')}
          </a>
        )}
      </div>
    </td>
    <td className={`${TD} text-text`}>
      <div className="truncate max-w-[192px]" title={item.original_name}>{item.original_name}</div>
      <div className="text-xs text-text-secondary truncate max-w-[192px]" title={item.filename}>{item.filename}</div>
    </td>
    <td className={`${TD} text-text-secondary`}>{formatBytes(item.size_bytes)}</td>
  </>
}

const NO_FAILURES = { total: 0, list: [] }

function LibraryPanel({ kind }) {
  const { t } = useTranslation()
  const cfg = LIBRARY[kind]
  const k = (key) => `admin.${kind}.${key}`
  const { data: items = [], setData: setItems, loading, error, reload } = useAsync(() => api.get(cfg.endpoint).then(list), [kind])
  const [expanded, setExpanded] = useState(() => new Set())
  const [copied, setCopied] = useState(null)
  const [unusedOnly, setUnusedOnly] = useState(false)

  const handleDelete = async (item) => {
    if (item.reference_count > 0) return
    if (!(await askConfirm({ title: t(k('confirmDelete'), { name: cfg.nameOf(item) }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`${cfg.endpoint}/${item.id}`)
      setItems((prev) => prev.filter((m) => m.id !== item.id))
    }, t(k('deleteFailed')))
  }

  const toggleExpanded = (id) => setExpanded((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const copy = async (item) => {
    const snippet = cfg.snippet(item)
    try {
      await navigator.clipboard.writeText(snippet)
      setCopied(item.id)
      setTimeout(() => setCopied((c) => (c === item.id ? null : c)), 1500)
    } catch {
      alert(t(k('copyFailed'), { snippet }))
    }
  }

  const unused = items.filter((m) => m.reference_count === 0)
  const visible = unusedOnly ? unused : items
  const ready = !loading && !error
  const selection = useSelection(unused.map((m) => m.id))
  const [deleted, setDeleted] = useState(null)
  const [failures, setFailures] = useState(NO_FAILURES)
  const busy = deleted !== null

  const deleteSelected = async () => {
    const targets = unused.filter((m) => selection.isSelected(m.id))
    if (!(await askConfirm({ title: t(k('confirmDeleteMany'), { count: targets.length }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    setFailures(NO_FAILURES)
    setDeleted(0)
    const failed = await runEach(targets, (m) => api.delete(`${cfg.endpoint}/${m.id}`), setDeleted)
    const kept = new Set(failed.map(({ item }) => item.id))
    const removed = new Set(targets.map((m) => m.id).filter((id) => !kept.has(id)))
    setItems((prev) => prev.filter((m) => !removed.has(m.id)))
    selection.replace(kept)
    setFailures({
      total: targets.length,
      list: failed.map(({ item, error: err }) => ({
        key: item.id, name: cfg.nameOf(item), reason: errDetail(err, t(k('deleteFailed'))),
      })),
    })
    setDeleted(null)
  }

  const refresh = () => {
    setFailures(NO_FAILURES)
    reload()
  }

  return (
    <>
      <SelectionBar
        className="mb-4"
        count={selection.selected.length}
        onClear={() => selection.replace([])}
        busy={busy}
        actions={
          <button onClick={deleteSelected} disabled={busy} className={BTN_SM_DANGER}>
            {busy ? t(k('deleting'), { done: deleted, total: selection.selected.length }) : t(k('deleteSelected'))}
          </button>
        }
      >
        <p className="text-sm text-text-secondary">{t(k('summary'), cfg.summary(items, unused.length))}</p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
            <input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />
            {t(k('showUnusedOnly'))}
          </label>
          <button onClick={refresh} className={BTN_SM_ALT}>{t(k('refresh'))}</button>
        </div>
      </SelectionBar>
      <BulkFailures
        title={t(k('bulkDeleteFailed'), { failed: failures.list.length, total: failures.total })}
        failures={failures.list}
      />

      {loading && <p className="text-sm text-text-secondary">{t('common.loading')}</p>}
      {error && <p className="text-sm text-red-600">{errDetail(error, t(k('failedLoad')))}</p>}
      {ready && items.length === 0 && <p className="text-sm text-text-secondary">{t(k('empty'))}</p>}
      {ready && items.length > 0 && visible.length === 0 && (
        <p className="text-sm text-text-secondary">{t(k('emptyFiltered'))}</p>
      )}

      {ready && visible.length > 0 && (
        <DataTable
          cols={cfg.cols.map((c) => (c === 'preview' ? (
            <span className="inline-flex items-center gap-2">
              <SelectBox
                aria-label={t('selection.selectAll')}
                checked={selection.all}
                indeterminate={selection.some}
                disabled={busy || unused.length === 0}
                onChange={selection.toggleAll}
              />
              {t(k(`col.${c}`))}
            </span>
          ) : t(k(`col.${c}`))))}
        >
          {visible.map((item) => {
            const hasRefs = item.reference_count > 0
            return (
              <Fragment key={item.id}>
                <tr className={`border-b border-border align-top ${selection.isSelected(item.id) ? 'bg-primary-soft' : ''}`}>
                  <LibraryCells
                    item={item}
                    select={
                      <SelectBox
                        aria-label={t('selection.selectRow', { name: cfg.nameOf(item) })}
                        checked={!hasRefs && selection.isSelected(item.id)}
                        disabled={hasRefs || busy}
                        title={hasRefs ? t(k('deleteRefsTip')) : undefined}
                        onChange={(e) => selection.toggle(item.id, e.nativeEvent.shiftKey)}
                      />
                    }
                  />
                  <td className={TD}>
                    {hasRefs ? (
                      <button onClick={() => toggleExpanded(item.id)} className="text-primary hover:underline">
                        {t(k('pages'), { count: item.reference_count })}
                      </button>
                    ) : (
                      <span className="text-text-secondary">{t(k('unused'))}</span>
                    )}
                  </td>
                  <td className={`${TD} text-text-secondary`}>
                    <div>{item.uploaded_by_name || item.created_by_name || '-'}</div>
                    <div className="text-xs">{fmtDate(item.uploaded_at || item.created_at, '')}</div>
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    <button onClick={() => copy(item)} className={LINK_BTN} title={t(k('copyTitle'))}>
                      {copied === item.id ? t(k('copied')) : t(k('copy'))}
                    </button>
                    <button
                      onClick={() => handleDelete(item)}
                      disabled={hasRefs || busy}
                      className={`${DEL_BTN} disabled:opacity-40 disabled:cursor-not-allowed`}
                      title={hasRefs ? t(k('deleteRefsTip')) : t(k('deleteTip'))}
                    >
                      {t(k('delete'))}
                    </button>
                  </td>
                </tr>
                {expanded.has(item.id) && hasRefs && (
                  <tr className="border-b border-border bg-surface-hover">
                    <td colSpan={cfg.cols.length} className={TD}>
                      <div className="text-xs text-text-secondary mb-1">{t(k('referencedBy'))}</div>
                      <ul className="flex flex-wrap gap-2">
                        {item.referenced_pages.map((p) => (
                          <li key={p.id}>
                            <Link
                              to={`/page/${p.slug}`}
                              className={`text-sm hover:underline ${p.deleted ? 'text-text-secondary italic' : 'text-primary'}`}
                              title={p.deleted ? t(k('inTrashTitle')) : undefined}
                            >
                              {p.title}{p.deleted ? t(k('inTrash')) : ''}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </DataTable>
      )}
    </>
  )
}

const EMPTY_TEMPLATE = { name: '', description: '', content_md: '' }

function TemplateFields({ value, onChange, cls }) {
  const { t } = useTranslation()
  const set = (key) => (e) => onChange((prev) => ({ ...prev, [key]: e.target.value }))
  return <>
    <input type="text" placeholder={t('admin.templates.namePlaceholder')} value={value.name} onChange={set('name')} required className={`${cls} ${INPUT}`} />
    <input type="text" placeholder={t('admin.templates.descriptionPlaceholder')} value={value.description} onChange={set('description')} className={`${cls} ${INPUT}`} />
  </>
}

function TemplatesSection() {
  const { t } = useTranslation()
  const { data: templates = [], reload } = useAsync(() => api.get('/templates').then((r) => r.data || []))
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState(EMPTY_TEMPLATE)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)

  const save = (data, request, done, fallback) => async (e) => {
    e.preventDefault()
    setError('')
    if (!data.content_md.trim()) {
      setError(t('admin.templates.contentRequired'))
      return
    }
    try {
      await request()
      done()
      reload()
    } catch (err) {
      setError(errDetail(err, fallback))
    }
  }

  const handleCreate = save(form, () => api.post('/templates', form), () => {
    setForm(EMPTY_TEMPLATE)
    setShowCreate(false)
  }, t('admin.templates.createFailed'))

  const handleUpdate = editing && save(editing, () => api.put(`/templates/${editing.id}`, {
    name: editing.name,
    description: editing.description,
    content_md: editing.content_md,
  }), () => setEditing(null), t('admin.templates.saveFailed'))

  const handleDelete = async (id) => {
    if (!(await askConfirm({ title: t('admin.templates.confirmDelete'), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/templates/${id}`)
      reload()
    }, t('admin.templates.deleteFailed'))
  }

  const editor = (value, setValue, minH, key) => (
    <div className={`border border-border rounded-lg overflow-hidden ${minH} max-h-[400px] overflow-y-auto bg-surface`}>
      <Editor key={key} defaultValue={value.content_md} onChange={(md) => setValue((prev) => prev && { ...prev, content_md: md })} />
    </div>
  )
  const buttons = (submitCls, submitLabel, onCancel) => (
    <div className="flex items-center gap-3">
      <button type="submit" className={submitCls}>{submitLabel}</button>
      <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-text-secondary hover:text-text">
        {t('admin.templates.cancel')}
      </button>
    </div>
  )
  const errorLine = error && <p className="text-sm text-red-600">{error}</p>

  return (
    <Card
      title={t('admin.templates.title')}
      actions={
        <button onClick={() => { setShowCreate(!showCreate); setForm(EMPTY_TEMPLATE); setError('') }} className={BTN_SM}>
          {t('admin.templates.addTemplate')}
        </button>
      }
    >
      {showCreate && (
        <form onSubmit={handleCreate} className={`${SUB_FORM} space-y-3`}>
          <div className="flex flex-col sm:flex-row gap-3"><TemplateFields value={form} onChange={setForm} cls="flex-1" /></div>
          {editor(form, setForm, 'min-h-[200px]')}
          {buttons(BTN_GO, t('admin.templates.create'), () => { setShowCreate(false); setForm(EMPTY_TEMPLATE); setError('') })}
          {errorLine}
        </form>
      )}

      {templates.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('admin.templates.empty')}</p>
      ) : (
        <DataTable cols={['name', 'description', 'created', 'actions'].map((c) => t(`admin.templates.col.${c}`))}>
          {templates.map((tmpl) => (
            <tr key={tmpl.id} className="border-b border-border">
              <td className={`${TD} text-text`}>{tmpl.name}</td>
              <td className={`${TD} text-text-secondary`}>{tmpl.description || '-'}</td>
              <td className={`${TD} text-text-secondary`}>{fmtDate(tmpl.created_at)}</td>
              <td className={`${TD} text-right whitespace-nowrap`}>
                <button
                  onClick={() => { setEditing({ id: tmpl.id, name: tmpl.name, description: tmpl.description, content_md: tmpl.content_md }); setError('') }}
                  className="text-primary hover:underline text-sm mr-3"
                >
                  {t('admin.templates.edit')}
                </button>
                <button onClick={() => handleDelete(tmpl.id)} className={DEL_BTN}>{t('admin.templates.delete')}</button>
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      {editing && (
        <Modal className="max-w-3xl">
          <form onSubmit={handleUpdate} className="p-6 space-y-3">
            <h3 className="text-lg font-semibold text-text">{t('admin.templates.editTitle')}</h3>
            <TemplateFields value={editing} onChange={setEditing} cls="w-full" />
            {editor(editing, setEditing, 'min-h-[250px]', editing.id)}
            {buttons(BTN, t('admin.templates.save'), () => { setEditing(null); setError('') })}
            {errorLine}
          </form>
        </Modal>
      )}
    </Card>
  )
}

function LibrarySection() {
  const { t } = useTranslation()
  return (
    <Card title={t('admin.library.title')}>
      <LibraryPanel kind="media" />
    </Card>
  )
}

export default function Admin() {
  const { t } = useTranslation()
  const { user } = useAuth()

  if (user?.role !== 'admin') {
    return <div className="text-center text-text-secondary mt-8">{t('admin.adminRequired')}</div>
  }

  const sections = [
    ['site', SiteSettingsSection],
    ['email', EmailSection],
    ['users', UsersSection],
    ['groups', GroupsSection],
    ['templates', TemplatesSection],
    ['library', LibrarySection],
    ['webhooks', WebhooksSection],
    ['import', ImportSection],
    ['backup', BackupSection],
    ['export', ExportSection],
  ].map(([key, Section]) => ({ id: `admin-${key}`, title: t(`admin.${key}.title`), Section }))

  return (
    <div className="page-frame page-frame--rail">
      <div className="min-w-0 sheet-stack">
        <PageHeading title={t('admin.title')} />
        {sections.map((section) => (
          <div key={section.id} id={section.id} className="scroll-mt-6">
            <section.Section />
          </div>
        ))}
      </div>
      <SectionRail sections={sections} />
    </div>
  )
}
