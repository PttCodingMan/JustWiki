import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { askConfirm } from '../lib/askConfirm'
import api from '../api/client'
import useAsync from '../hooks/useAsync'
import { Notice, SelectBox, SelectionBar, BulkFailures } from '../components/ui'
import Modal from '../components/Modal'
import { PageBody } from '../components/Viewer/PageParts'
import { errDetail, BTN_SM } from '../lib/ui'
import useSelection from '../hooks/useSelection'
import { runEach } from '../lib/bulk'
import useAuth from '../store/useAuth'
import usePages from '../store/usePages'
import { parseServerTime } from '../lib/format'
import PageHeading from '../components/PageHeading'

const BULK = {
  restore: {
    request: (slug) => api.post(`/trash/${slug}/restore`),
    fallback: 'trash.restoreFailed',
    failedTitle: 'trash.bulkRestoreFailed',
  },
  purge: {
    request: (slug) => api.delete(`/trash/${slug}`),
    fallback: 'trash.purgeFailed',
    failedTitle: 'trash.bulkPurgeFailed',
  },
}

const NO_FAILURES = { action: null, total: 0, list: [] }

export default function Trash() {
  const { t } = useTranslation()
  const { data: items = [], loading, error: loadError, reload: load } = useAsync(
    () => api.get('/trash').then((res) => res.data.items || []),
  )
  const [actionError, setActionError] = useState('')
  const [busySlug, setBusySlug] = useState(null)
  const [preview, setPreview] = useState(null)
  const { user } = useAuth()
  const fetchTree = usePages((s) => s.fetchTree)
  const isAdmin = user?.role === 'admin'
  const selection = useSelection(items.map((i) => i.slug))
  const [bulk, setBulk] = useState(null)
  const [failures, setFailures] = useState(NO_FAILURES)

  const error = actionError || (loadError && errDetail(loadError, loadError.message || t('trash.failedLoad')))

  const handleRestore = async (slug) => {
    setBusySlug(slug)
    setActionError('')
    try {
      await api.post(`/trash/${slug}/restore`)
      setPreview(null)
      await fetchTree()
      await load()
    } catch (err) {
      setActionError(errDetail(err, t('trash.restoreFailed')))
    } finally {
      setBusySlug(null)
    }
  }

  const confirmPurgeMany = (targets) => {
    const subpages = targets.reduce((n, i) => n + (i.descendant_count || 0), 0)
    const title = subpages
      ? t('trash.confirmPurgeManyTree', { count: targets.length, subpages: t('trash.subpageCount', { count: subpages }) })
      : t('trash.confirmPurgeMany', { count: targets.length })
    return askConfirm({ title, confirmLabel: t('trash.deleteForever'), variant: 'danger' })
  }

  const runSelected = async (action) => {
    const targets = items.filter((i) => selection.isSelected(i.slug))
    if (action === 'purge' && !(await confirmPurgeMany(targets))) return
    const { request, fallback } = BULK[action]
    setActionError('')
    setFailures(NO_FAILURES)
    setBulk({ action, done: 0, total: targets.length })
    const failed = await runEach(targets, (i) => request(i.slug), (done) => setBulk({ action, done, total: targets.length }))
    selection.replace(failed.map(({ item }) => item.slug))
    setFailures({
      action,
      total: targets.length,
      list: failed.map(({ item, error }) => ({ key: item.slug, name: item.title, reason: errDetail(error, t(fallback)) })),
    })
    // 側欄的頁面樹只在有頁面被還原時才會變
    if (action === 'restore' && failed.length < targets.length) await fetchTree()
    await load()
    setBulk(null)
  }

  const handlePurge = async ({ slug, title, descendant_count: count }) => {
    const message = count
      ? t('trash.confirmPurgeTree', { title, count })
      : t('trash.confirmPurge', { title })
    if (!(await askConfirm({ title: message, confirmLabel: t('trash.deleteForever'), variant: 'danger' }))) return
    setBusySlug(slug)
    setActionError('')
    try {
      await api.delete(`/trash/${slug}`)
      setPreview(null)
      await load()
    } catch (err) {
      setActionError(errDetail(err, t('trash.purgeFailed')))
    } finally {
      setBusySlug(null)
    }
  }

  return (
    <div className="page-frame">
      <PageHeading
        title={t('trash.title')}
        intro={<>{t('trash.intro')}{user?.role === 'admin' ? t('trash.introAdmin') : t('trash.introOthers')}</>}
      />

      {error && <Notice className="mb-4 px-3 py-2">{error}</Notice>}
      {failures.action && (
        <BulkFailures
          title={t(BULK[failures.action].failedTitle, { failed: failures.list.length, total: failures.total })}
          failures={failures.list}
        />
      )}

      {loading ? (
        <div className="text-text-secondary">{t('common.loading')}</div>
      ) : items.length === 0 ? (
        <p className="ruled-empty">{t('trash.empty')}</p>
      ) : (
        <div className="ruled-list overflow-x-auto">
          <SelectionBar
            className="py-2"
            count={selection.selected.length}
            onClear={() => selection.replace([])}
            busy={!!bulk}
            actions={<>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => runSelected('purge')}
                  disabled={!!bulk}
                  className="px-3 py-1.5 rounded-lg text-sm text-red-600 dark:text-red-400 border border-red-600/40 dark:border-red-400/40 hover:bg-red-600/10 disabled:opacity-60 disabled:cursor-wait"
                >
                  {bulk?.action === 'purge' ? t('trash.purging', bulk) : t('trash.purgeSelected')}
                </button>
              )}
              <button type="button" onClick={() => runSelected('restore')} disabled={!!bulk} className={`${BTN_SM} disabled:opacity-60 disabled:cursor-wait`}>
                {bulk?.action === 'restore' ? t('trash.restoring', bulk) : t('trash.restoreSelected')}
              </button>
            </>}
          >
            <p className="text-sm text-text-secondary">{t('trash.summary', { count: items.length })}</p>
          </SelectionBar>
          <table className="w-full">
            <thead className="border-b border-border">
              <tr className="text-left text-xs font-semibold text-text-secondary">
                <th className="px-3 py-3 first:pl-0 last:pr-0 w-px">
                  <SelectBox
                    aria-label={t('selection.selectAll')}
                    checked={selection.all}
                    indeterminate={selection.some}
                    disabled={!!bulk}
                    onChange={selection.toggleAll}
                  />
                </th>
                <th className="px-3 py-3 first:pl-0 last:pr-0">{t('trash.col.title')}</th>
                <th className="px-3 py-3 first:pl-0 last:pr-0 max-sm:hidden">{t('trash.col.author')}</th>
                <th className="px-3 py-3 first:pl-0 last:pr-0">{t('trash.col.deleted')}</th>
                <th className="px-3 py-3 first:pl-0 last:pr-0 text-right">{t('trash.col.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <tr key={item.id} className={`text-sm ${selection.isSelected(item.slug) ? 'bg-primary-soft' : ''}`}>
                  <td className="px-3 py-3 first:pl-0 last:pr-0">
                    <SelectBox
                      aria-label={t('selection.selectRow', { name: item.title })}
                      checked={selection.isSelected(item.slug)}
                      disabled={!!bulk}
                      onChange={(e) => selection.toggle(item.slug, e.nativeEvent.shiftKey)}
                    />
                  </td>
                  <td className="px-3 py-3 first:pl-0 last:pr-0">
                    <button
                      type="button"
                      onClick={() => setPreview(item)}
                      title={t('trash.preview')}
                      className="font-medium text-text text-left hover:text-primary hover:underline"
                    >
                      {item.title}
                    </button>
                    {item.descendant_count > 0 && (
                      <span className="ml-2 text-xs text-text-secondary">
                        {t('trash.subpages', { count: item.descendant_count })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 first:pl-0 last:pr-0 text-text-secondary max-sm:hidden">
                    {item.author_name ? (
                      item.author_username ? (
                        <Link
                          to={`/u/${encodeURIComponent(item.author_username)}`}
                          className="hover:text-text hover:underline"
                        >
                          {item.author_name}
                        </Link>
                      ) : (
                        item.author_name
                      )
                    ) : '—'}
                  </td>
                  <td className="px-3 py-3 first:pl-0 last:pr-0 text-text-secondary">
                    {parseServerTime(item.deleted_at)?.toLocaleString() ?? '—'}
                  </td>
                  <td className="px-3 py-3 first:pl-0 last:pr-0 text-right">
                    <button
                      onClick={() => handleRestore(item.slug)}
                      disabled={!!bulk || busySlug === item.slug}
                      className="text-sm text-primary hover:underline mr-3 disabled:opacity-50"
                    >
                      {t('trash.restore')}
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => handlePurge(item)}
                        disabled={!!bulk || busySlug === item.slug}
                        className="text-sm text-red-600 hover:underline disabled:opacity-50"
                      >
                        {t('trash.deleteForever')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && (
        <Modal
          onClose={() => setPreview(null)}
          className="max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
          aria-labelledby="trash-preview-title"
        >
          <div className="px-6 pt-5 pb-3 border-b border-hairline">
            <span className="eyebrow">{t('trash.preview')}</span>
            <h2 id="trash-preview-title" className="text-[19px] font-semibold tracking-tight text-text mt-1">
              {preview.title}
            </h2>
            <p className="text-xs text-text-secondary mt-1">
              {preview.author_name && <>{preview.author_name} · </>}
              {t('trash.col.deleted')}: {parseServerTime(preview.deleted_at)?.toLocaleString() ?? '—'}
            </p>
          </div>
          <div className="px-6 py-4 overflow-y-auto flex-1 min-h-0">
            {preview.content_md?.trim() ? (
              <PageBody page={preview} />
            ) : (
              <p className="text-sm text-text-secondary">{t('trash.previewEmpty')}</p>
            )}
          </div>
          <div className="flex justify-end gap-2 px-6 py-4 bg-bg/60 border-t border-hairline">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="h-9 px-4 rounded-[10px] text-[13px] font-medium text-text bg-surface border border-border shadow-xs hover:bg-surface-hover transition-colors"
            >
              {t('trash.close')}
            </button>
            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={() => handlePurge(preview)}
                disabled={busySlug === preview.slug}
                className="h-9 px-4 rounded-[10px] text-[13px] font-medium bg-red-600 hover:bg-red-700 text-white shadow-sm transition-colors disabled:opacity-50"
              >
                {t('trash.deleteForever')}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleRestore(preview.slug)}
              disabled={busySlug === preview.slug}
              className="h-9 px-4 rounded-[10px] text-[13px] font-medium btn-primary transition-colors disabled:opacity-50"
            >
              {t('trash.restore')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
