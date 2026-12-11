import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../store/usePages'
import useTags from '../store/useTags'
import useSettings from '../store/useSettings'
import useHomeSlug from '../hooks/useHomeSlug'
import { parseServerTime } from '../lib/format'

const PER_PAGE = 20

export default function Home() {
  const { t } = useTranslation()
  const { pages, total, loading, fetchPages } = usePages()
  const { allTags, fetchAllTags } = useTags()
  const siteName = useSettings((s) => s.site_name)
  const homeSlug = useHomeSlug()
  const settingsLoaded = useSettings((s) => s.loaded)
  const [page, setPage] = useState(1)

  useEffect(() => {
    if (homeSlug) return
    document.title = `${t('home.browserTitle')} - ${siteName}`
    return () => { document.title = siteName }
  }, [siteName, homeSlug, t])

  useEffect(() => {
    if (homeSlug) return
    fetchPages(page, PER_PAGE)
    fetchAllTags()
  }, [page, homeSlug])

  // Wait until settings load so we don't briefly render the page list
  // before redirecting (and don't fire a needless /api/pages request).
  if (!settingsLoaded) return null
  if (homeSlug) return <Navigate to={`/page/${homeSlug}`} replace />

  const totalPages = Math.ceil(total / PER_PAGE)

  return (
    <div className="page-frame">
      <header className="mb-10 sm:mb-12">
        <h1 className="page-title !text-[clamp(2.75rem,2rem+3vw,4.5rem)]">{t('home.title')}</h1>
        {total > 0 && (
          <p className="mt-3 text-text-secondary text-sm tabular-nums">
            {t('home.pageCount', { count: total })}
          </p>
        )}
      </header>

      {/* Tag filter bar */}
      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-8">
          {allTags.map((t) => (
            <Link
              key={t.name}
              to={`/search?q=&tag=${encodeURIComponent(t.name)}`}
              className="h-7 inline-flex items-center gap-1 text-xs font-medium px-3 bg-surface text-text-secondary rounded-full border border-border hover:border-text-tertiary hover:text-text transition-colors"
            >
              <span className="opacity-50">#</span>{t.name} <span className="opacity-50 tabular-nums">{t.page_count}</span>
            </Link>
          ))}
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label={t('common.loading')}>
          {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-12 rounded-lg" />)}
        </div>
      ) : pages.length === 0 ? (
        <div className="py-20 border-t border-border">
          <p className="font-display text-3xl text-text mb-6">{t('common.noPagesYet')}</p>
          <Link to="/new" className="btn-primary !h-10 !px-5">
            {t('common.createFirstPage')}
          </Link>
        </div>
      ) : (
        <>
          <ol className="border-t border-border">
            {pages.map((p) => (
              <li key={p.id} className="border-b border-border">
                <Link
                  to={`/page/${p.slug}`}
                  className="group flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4 sm:px-3 sm:-mx-3 rounded-lg hover:bg-surface transition-colors"
                >
                  <span className="font-semibold text-[17px] text-text group-hover:text-primary transition-colors">{p.title}</span>
                  <span className="flex gap-4 text-xs text-text-secondary tabular-nums">
                    <span>{t('common.views', { count: p.view_count })}</span>
                    <time dateTime={p.updated_at}>{parseServerTime(p.updated_at)?.toLocaleDateString()}</time>
                  </span>
                </Link>
              </li>
            ))}
          </ol>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 mt-10">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="h-9 px-3.5 text-[13px] font-medium rounded-lg border border-border bg-surface text-text hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {t('common.previous')}
              </button>
              <div className="flex gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    onClick={() => setPage(p)}
                    aria-current={p === page ? 'page' : undefined}
                    className={`w-9 h-9 text-[13px] font-medium rounded-lg tabular-nums transition-colors ${
                      p === page
                        ? 'bg-text text-bg'
                        : 'hover:bg-surface-hover text-text-secondary'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="h-9 px-3.5 text-[13px] font-medium rounded-lg border border-border bg-surface text-text hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {t('common.next')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
