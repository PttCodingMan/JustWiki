import { Link } from 'react-router-dom'
import MarkdownViewer from './MarkdownViewer'
import MindmapView from '../MindmapView'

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

/** A page's body: the mindmap for mindmap pages, else rendered markdown. */
export function PageBody({ page, ...viewerProps }) {
  return page.page_type === 'mindmap' ? (
    <div className="bg-surface rounded-2xl shadow-sm border border-hairline p-4 sm:p-6">
      <MindmapView content={page.content_md} title={page.title} layout={page.mindmap_layout || 'lr'} />
    </div>
  ) : (
    <MarkdownViewer content={page.content_md} {...viewerProps} />
  )
}
