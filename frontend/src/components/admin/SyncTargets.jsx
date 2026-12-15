import { useState, useEffect, useRef } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import usePages from '../../store/usePages'
import api from '../../api/client'
import { Notice } from '../ui'
import { relativeTime, parseServerTime } from '../../lib/format'
import { flattenTree } from '../../lib/pageTree'
import { INPUT, BTN, BTN_SM, BTN_SM_ALT } from '../../lib/ui'
import PasswordInput from '../PasswordInput'
import ConfirmDialog from '../ConfirmDialog'
import { BackupNoteList } from './AutoBackup'
import backupError from './backupError'
import ActionMessage from './ActionMessage'
import useAction from './useAction'
import useBackupStatus from './useBackupStatus'
import { SHORT_COMMIT, repoLabel } from './gitRemote'

const SYNC_FIELD_OF_ERROR = {
  name_required: 'name',
  remote_invalid: 'remote',
  remote_required: 'remote',
  branch_invalid: 'branch',
  target_exists: 'branch',
  scope_page_missing: 'scope_slug',
  site_url_required: 'site_url',
  site_url_invalid: 'site_url',
}
const NEW_SYNC_TARGET = {
  name: '', format: 'jw', scope_kind: 'subtree', scope_slug: '', site_url: '', remote: '', branch: 'main',
  enabled: false, interval_hours: 24,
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
    : { ...target, scope_slug: target.scope_slug || '', site_url: target.site_url || '' }))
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
    // 靜態網站公開在網路上，只能放公開頁面
    const scopeKind = form.format === 'static' ? 'public' : form.scope_kind
    const body = {
      name: form.name.trim(),
      format: form.format,
      scope_kind: scopeKind,
      scope_slug: scopeKind === 'subtree' ? form.scope_slug : null,
      ...(form.format === 'static' ? { site_url: form.site_url.trim() } : {}),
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
            <legend className="block text-sm font-medium text-text mb-2">{t('admin.backup.sync.format')}</legend>
            <div className="space-y-2">
              {['jw', 'static'].map((format) => (
                <label key={format} className="flex items-center gap-2 text-sm text-text">
                  <input
                    type="radio"
                    name={`${idPrefix}-format`}
                    checked={form.format === format}
                    onChange={() => set('format', format)}
                  />
                  {t(`admin.backup.sync.format_${format}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {form.format === 'static' ? (
            <>
              {textField('site_url', { inputMode: 'url', placeholder: 'https://name.github.io/wiki/' })}
              <p className="text-xs text-text-secondary">{t('admin.backup.sync.staticScopeHint')}</p>
            </>
          ) : (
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
          )}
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
  const run = useAction()
  const [freshCommit, setFreshCommit] = useState(null)
  const nameId = `sync-target-${target.id}-name`
  const busy = run.pending || target.running
  const editRef = useRef(null)
  const wasEditing = useRef(editing)

  // 表單收起後把焦點還給打開它的按鈕，不讓焦點掉回頁首
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const handleRun = () => run.perform(async () => {
    const res = await api.post(`/sync-targets/${target.id}/run`)
    onChanged(res.data)
    setFreshCommit(res.data.last_commit)
    return t('admin.backup.sync.ran')
  }, (err) => {
    refresh()
    return syncError(err, t, t('admin.backup.sync.runFailed'))
  })

  const scope = target.format === 'static'
    ? t('admin.backup.sync.scopeStatic', { count: target.exported_count })
    : target.scope_kind === 'subtree'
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
          {target.format === 'static' && target.site_url && (
            <p className="sync-where">
              <a href={target.site_url} target="_blank" rel="noreferrer" className="git-repo">{target.site_url}</a>
            </p>
          )}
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
          <ActionMessage message={run.message} className="text-right" />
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

export default function SyncTargets() {
  const { t } = useTranslation()
  // 頁面樹由 Layout 載入到共用的 store，這裡直接讀
  const tree = usePages((s) => s.tree)
  const {
    status: targets, now, error, setStatus: setTargets, reload,
  } = useBackupStatus(() => api.get('/sync-targets').then((res) => res.data))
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

  if (error) return <Notice className="p-3">{syncError(error, t, t('admin.backup.sync.loadFailed'))}</Notice>
  if (!targets) return <div className="min-h-40" aria-busy="true" aria-label={t('common.loading')} />

  const replace = (updated) => setTargets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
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
              refresh={reload}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
