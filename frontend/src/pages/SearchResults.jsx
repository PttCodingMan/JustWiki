import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import DOMPurify from 'dompurify'
import useSearch from '../store/useSearch'
import useTags from '../store/useTags'

// Defense-in-depth: even though the backend HTML-escapes snippet text before
// wrapping matches in <mark>, we sanitize again here so a future bug in the
// escape path can't reach dangerouslySetInnerHTML with arbitrary HTML.
const SNIPPET_SANITIZE_CONFIG = { ALLOWED_TAGS: ['mark'], ALLOWED_ATTR: [] }

export default function SearchResults() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const q = searchParams.get('q') || ''
  const tag = searchParams.get('tag') || ''
  const { results, total, loading, search, clearSearch } = useSearch()
  const { allTags, fetchAllTags } = useTags()
  const [selectedTag, setSelectedTag] = useState(tag)
  const [draft, setDraft] = useState(q)

  // 從導覽列或 Ctrl+K 再次搜尋時網址會變，輸入框要跟著換成新的關鍵字
  useEffect(() => {
    setDraft(q)
  }, [q])

  // Same for the tag filter (back/forward, or a tag chip linked from Home).
  useEffect(() => {
    setSelectedTag(tag)
  }, [tag])

  useEffect(() => {
    fetchAllTags()
  }, [fetchAllTags])

  // A tag alone is a valid query — Home's tag chips link to /search?q=&tag=…
  useEffect(() => {
    if (q || selectedTag) search(q, selectedTag || null)
    else clearSearch()
  }, [q, selectedTag, search, clearSearch])

  const submit = (e) => {
    e.preventDefault()
    const next = draft.trim()
    if (!next || next === q) return
    setSearchParams(selectedTag ? { q: next, tag: selectedTag } : { q: next })
  }

  return (
    <div className="max-w-4xl">
      <h1 className="sr-only">{t('searchResults.heading')}</h1>
      <form role="search" onSubmit={submit} className="search-hero">
        <svg className="search-hero-icon" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={t('searchResults.heading')}
          placeholder={t('searchModal.placeholder')}
          className="search-hero-input"
        />
      </form>
      <p className="text-sm text-text-secondary mt-3 mb-8" aria-live="polite">
        {loading ? t('searchResults.searching') : t('searchResults.resultCount', { count: total })}
      </p>

      {/* Tag filter */}
      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-8">
          <button
            onClick={() => setSelectedTag('')}
            className={`h-7 text-xs font-medium px-3 rounded-full border transition-colors ${
              !selectedTag ? 'bg-text text-bg border-text' : 'bg-surface text-text-secondary border-border hover:border-text-tertiary hover:text-text'
            }`}
          >
            {t('searchResults.all')}
          </button>
          {allTags.map((t) => (
            <button
              key={t.id}
              onClick={() => setSelectedTag(t.name)}
              className={`h-7 text-xs font-medium px-3 rounded-full border transition-colors ${
                selectedTag === t.name ? 'bg-text text-bg border-text' : 'bg-surface text-text-secondary border-border hover:border-text-tertiary hover:text-text'
              }`}
            >
              <span className="opacity-50">#</span>{t.name} <span className="opacity-50 tabular-nums">{t.page_count}</span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label={t('searchResults.searching')}>{[0, 1, 2].map((i) => <div key={i} className="skeleton h-24 rounded-lg" />)}</div>
      ) : results.length === 0 ? (
        <div className="text-center py-20 font-display text-2xl text-text-secondary">
          {t('searchResults.noResults', { q: q || (selectedTag ? `#${selectedTag}` : '') })}
        </div>
      ) : (
        <ol className="border-t border-border">
          {results.map((r) => (
            <li key={r.id} className="border-b border-border">
              <Link
                to={`/page/${r.slug}`}
                className="group block py-5 sm:px-3 sm:-mx-3 rounded-lg hover:bg-surface transition-colors"
              >
                <div className="flex items-baseline gap-3">
                  <span className="font-semibold text-[17px] text-text group-hover:text-primary transition-colors">{r.title}</span>
                  {r.page_type === 'mindmap' && (
                    <span className="shrink-0 text-xs text-text-secondary">{t('searchResults.mindmap')}</span>
                  )}
                </div>
                <div
                  className="text-[15px] leading-relaxed text-text-secondary mt-1.5 line-clamp-2"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(r.snippet || '', SNIPPET_SANITIZE_CONFIG),
                  }}
                />
                <div className="flex gap-4 text-xs text-text-secondary mt-2.5 tabular-nums">
                  <span>{t('common.views', { count: r.view_count })}</span>
                  <time dateTime={r.updated_at}>{new Date(r.updated_at).toLocaleDateString()}</time>
                </div>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
