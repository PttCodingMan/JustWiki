import { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Notice } from '../ui'
import { relativeTime, parseServerTime } from '../../lib/format'
import { INPUT, BTN, BTN_SM_ALT } from '../../lib/ui'
import PasswordInput from '../PasswordInput'
import { BackupNoteList } from './AutoBackup'
import backupError from './backupError'
import { SHORT_COMMIT, repoLabel } from './gitRemote'

const GIT_FORM_KEYS = ['enabled', 'interval_hours', 'remote', 'branch']
// token 欄位一律從空白開始：已存的 token 不會回傳，留空代表沿用
const pickGitForm = (status) => ({ ...Object.fromEntries(GIT_FORM_KEYS.map((k) => [k, status[k]])), token: '' })
const GIT_FIELD_OF_ERROR = { remote_invalid: 'remote', remote_required: 'remote', branch_invalid: 'branch' }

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

export default function GitBackup() {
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
