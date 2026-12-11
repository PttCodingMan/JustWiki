import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { askConfirm } from '../lib/askConfirm'
import api from '../api/client'
import useAsync from '../hooks/useAsync'
import { Notice } from '../components/ui'
import Modal from '../components/Modal'
import { PageBody } from '../components/Viewer/PageParts'
import { errDetail } from '../lib/ui'
import useAuth from '../store/useAuth'
import usePages from '../store/usePages'
import { parseServerTime } from '../lib/format'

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
  const navigate = useNavigate()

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
      <div className="flex items-center justify-between mb-4">
        <h1 className="page-title">{t('trash.title')}</h1>
        <button
          onClick={() => navigate(-1)}
          className="text-sm text-text-secondary hover:text-text"
        >
          {t('trash.back')}
        </button>
      </div>

      <p className="text-sm text-text-secondary mb-6">
        {t('trash.intro')}
        {user?.role === 'admin' ? t('trash.introAdmin') : t('trash.introOthers')}
      </p>

      {error && <Notice className="mb-4 px-3 py-2">{error}</Notice>}

      {loading ? (
        <div className="text-text-secondary">{t('common.loading')}</div>
      ) : items.length === 0 ? (
        <p className="py-16 border-t border-border text-text-secondary">{t('trash.empty')}</p>
      ) : (
        <div className="bg-surface rounded-2xl shadow-sm border border-hairline overflow-hidden">
          <table className="w-full">
            <thead className="border-b border-border bg-surface-hover">
              <tr className="text-left text-xs font-semibold text-text-secondary">
                <th className="px-4 py-3">{t('trash.col.title')}</th>
                <th className="px-4 py-3">{t('trash.col.author')}</th>
                <th className="px-4 py-3">{t('trash.col.deleted')}</th>
                <th className="px-4 py-3 text-right">{t('trash.col.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <tr key={item.id} className="text-sm">
                  <td className="px-4 py-3">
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
                  <td className="px-4 py-3 text-text-secondary">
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
                  <td className="px-4 py-3 text-text-secondary">
                    {parseServerTime(item.deleted_at)?.toLocaleString() ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => handleRestore(item.slug)}
                      disabled={busySlug === item.slug}
                      className="text-sm text-primary hover:underline mr-3 disabled:opacity-50"
                    >
                      {t('trash.restore')}
                    </button>
                    {user?.role === 'admin' && (
                      <button
                        onClick={() => handlePurge(item)}
                        disabled={busySlug === item.slug}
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
