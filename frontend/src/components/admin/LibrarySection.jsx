import { useState, Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Card, DataTable, SelectBox, SelectionBar, BulkFailures } from '../ui'
import useSelection from '../../hooks/useSelection'
import { runEach } from '../../lib/bulk'
import useAsync from '../../hooks/useAsync'
import { formatBytes } from '../../lib/format'
import { BTN_SM_ALT, BTN_SM_DANGER, LINK_BTN, DEL_BTN, TD, errDetail, fmtDate } from '../../lib/ui'
import { askConfirm } from '../../lib/askConfirm'
import { attempt, list } from './request'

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
                        checked={selection.isSelected(item.id)}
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

export default function LibrarySection() {
  const { t } = useTranslation()
  return (
    <Card title={t('admin.library.title')}>
      <LibraryPanel kind="media" />
    </Card>
  )
}
