import { Link } from 'react-router-dom'
import MarkdownViewer from './MarkdownViewer'

/** Author initial bubble + name (linked to the profile when `username` is set). */
export function AuthorChip({ name, username }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold text-primary-text bg-primary"
        aria-hidden="true"
      >
        {(name || '?').trim().charAt(0).toUpperCase()}
      </span>
      {username ? (
        <Link to={`/u/${encodeURIComponent(username)}`} className="font-medium text-text hover:text-primary transition-colors">
          {name}
        </Link>
      ) : (
        <span className="font-medium text-text">{name}</span>
      )}
    </span>
  )
}

/** A page's body: its rendered markdown. */
export function PageBody({ page, ...viewerProps }) {
  return <MarkdownViewer content={page.content_md} {...viewerProps} />
}
