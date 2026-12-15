import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { parseServerTime } from '../../lib/format'

// 和後端 services/blog.POSTS_PER_PAGE 一致：靜態網站 sitemap 裡的分頁網址照這個數算
export const POSTS_PER_PAGE = 20

function query(params) {
  const search = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '' && v !== 1))
  const text = search.toString()
  return text ? `?${text}` : ''
}

function PostEntry({ post, lang, slug }) {
  const date = parseServerTime(post.published_at)
  const titleId = `post-${post.slug}`
  return (
    <article className="blog-entry" aria-labelledby={titleId}>
      <time className="blog-date" dateTime={date?.toISOString().replace('.000Z', 'Z')}>
        <span className="blog-day">{date?.getDate()}</span>
        <span className="blog-month">{date?.toLocaleDateString(lang, { month: 'short' })}</span>
      </time>
      <div className="blog-entry-body">
        <h3 id={titleId} className="blog-entry-title">
          <Link to={`/page/${post.slug}`}>{post.title}</Link>
        </h3>
        {post.excerpt && <p className="blog-excerpt">{post.excerpt}</p>}
        {post.tags.length > 0 && (
          <ul className="blog-entry-tags">
            {post.tags.map((tag) => (
              <li key={tag}><Link to={`/page/${slug}${query({ tag })}`}>{tag}</Link></li>
            ))}
          </ul>
        )}
      </div>
    </article>
  )
}

function groupByYear(posts) {
  const groups = []
  for (const post of posts) {
    const year = parseServerTime(post.published_at)?.getFullYear()
    if (groups.at(-1)?.year !== year) groups.push({ year, posts: [] })
    groups.at(-1).posts.push(post)
  }
  return groups
}

/** The posts of the blog `slug`, newest first, with its archive and pages. */
export default function BlogPosts({ slug }) {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const tag = params.get('tag') || undefined
  const year = params.get('year') ? Number(params.get('year')) : undefined
  // 回應記著是哪一次請求的，換頁或換篩選時舊的結果就不算數
  const request = JSON.stringify([slug, page, tag, year])
  const [result, setResult] = useState({ request: null })

  useEffect(() => {
    let live = true
    api.get(`/pages/${slug}/posts`, {
      params: { page, per_page: POSTS_PER_PAGE, ...(tag ? { tag } : {}), ...(year ? { year } : {}) },
    }).then(
      (res) => { if (live) setResult({ request, data: res.data }) },
      () => { if (live) setResult({ request, failed: true }) },
    )
    return () => { live = false }
  }, [request, slug, page, tag, year])

  const current = result.request === request ? result : {}
  if (current.failed) return <p className="blog-empty">{t('blog.loadFailed')}</p>
  const data = current.data
  if (!data) return <div className="min-h-40" aria-busy="true" aria-label={t('common.loading')} />

  const pages = Math.max(1, Math.ceil(data.total / data.per_page))
  const filtered = tag !== undefined || year !== undefined
  const lang = i18n.resolvedLanguage

  return (
    <section className="blog-posts no-print" aria-label={t('blog.posts')}>
      {(data.years.length > 1 || data.tags.length > 0) && (
        <nav className="blog-archive" aria-label={t('blog.archive')}>
          {/* 只有一個年份時，下面的年份標題已經說明了，不必再列 */}
          {data.years.length > 1 && (
            <ul className="blog-archive-years">
              {data.years.map((y) => (
                <li key={y.year}>
                  <Link to={`/page/${slug}${query({ year: y.year })}`} aria-current={year === y.year ? 'true' : undefined}>
                    {y.year}<span className="blog-count">{y.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data.tags.length > 0 && (
            <ul className="blog-archive-tags">
              {data.tags.map((x) => (
                <li key={x.name}>
                  <Link to={`/page/${slug}${query({ tag: x.name })}`} aria-current={tag === x.name ? 'true' : undefined}>
                    {x.name}<span className="blog-count">{x.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
      )}

      {filtered && (
        <p className="blog-filter-note" role="status">
          {tag !== undefined ? t('blog.filteredByTag', { tag }) : t('blog.filteredByYear', { year })}
          <Link to={`/page/${slug}`}>{t('blog.allPosts')}</Link>
        </p>
      )}

      {data.posts.length === 0 ? (
        <p className="blog-empty">{filtered ? t('blog.noMatch') : t('blog.empty')}</p>
      ) : groupByYear(data.posts).map((group) => (
        <section key={group.year} className="blog-year-group">
          <h2 className="blog-year">{group.year}</h2>
          {group.posts.map((post) => <PostEntry key={post.slug} post={post} lang={lang} slug={slug} />)}
        </section>
      ))}

      {pages > 1 && (
        <nav className="blog-pager" aria-label={t('blog.pages')}>
          {page > 1 ? (
            <Link to={`/page/${slug}${query({ page: page - 1, tag, year })}`} rel="prev">{t('blog.newer')}</Link>
          ) : <span />}
          <span className="blog-page-count">{t('blog.pageOf', { page, pages })}</span>
          {page < pages ? (
            <Link to={`/page/${slug}${query({ page: page + 1, tag, year })}`} rel="next">{t('blog.older')}</Link>
          ) : <span />}
        </nav>
      )}
    </section>
  )
}
