import { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Notice } from '../ui'
import { formatBytes, relativeTime, parseServerTime } from '../../lib/format'
import { INPUT, BTN, BTN_SM_ALT } from '../../lib/ui'
import backupError from './backupError'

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

export function BackupNoteList({ notes }) {
  if (notes.length === 0) return null
  return (
    <ul className="space-y-2">
      {notes.map(([tone, text]) => (
        <li key={text} className={`backup-note backup-note-${tone}`}>{text}</li>
      ))}
    </ul>
  )
}

export default function AutoBackup() {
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
