import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/** The posts published just before and after this one in its blog. */
export default function PostNav({ blog }) {
  const { t } = useTranslation()
  if (!blog.previous && !blog.next) return null
  return (
    <nav className="post-nav no-print" aria-label={t('blog.postNav')}>
      {blog.previous ? (
        <Link to={`/page/${blog.previous.slug}`} rel="prev" className="post-nav-link">
          <span className="post-nav-label">{t('blog.previous')}</span>
          <span className="post-nav-title">{blog.previous.title}</span>
        </Link>
      ) : <span />}
      {blog.next && (
        <Link to={`/page/${blog.next.slug}`} rel="next" className="post-nav-link post-nav-link--next">
          <span className="post-nav-label">{t('blog.next')}</span>
          <span className="post-nav-title">{blog.next.title}</span>
        </Link>
      )}
    </nav>
  )
}
