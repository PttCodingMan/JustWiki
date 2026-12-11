import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { askConfirm } from '../lib/askConfirm'
import DOMPurify from 'dompurify'
import useAuth from '../store/useAuth'
import useComments, { groupThreads } from '../store/useComments'
import useLiveComments from '../hooks/useLiveComments'
import { renderMentionsOnly } from '../lib/markdown'
import MentionAutocomplete from './MentionAutocomplete'
import { parseServerTime } from '../lib/format'

const FLASH_MS = 1600

const TEXTAREA = 'w-full p-2 border border-border rounded-lg text-sm focus:outline-none focus:border-primary resize-none bg-surface text-text'
// min-h-6: WCAG 2.2 target size (24px) for these small text buttons.
const ACTION = 'inline-flex items-center min-h-6 text-xs text-text-secondary hover:text-text'

/** The passage an inline comment quotes, clipped from the page. */
export function QuoteClip({ anchor, onClick, missing = false }) {
  const { t } = useTranslation()
  const body = <span className="quote-clip-text">{anchor.quote}</span>
  if (!onClick) return <blockquote className="quote-clip">{body}</blockquote>
  return (
    <div>
      <button
        type="button"
        className="quote-clip quote-clip-button"
        onClick={onClick}
        disabled={missing}
        title={missing ? undefined : t('inlineComments.showInPage')}
      >
        {body}
      </button>
      {missing && <p className="quote-clip-note">{t('inlineComments.quoteMissing')}</p>}
    </div>
  )
}

function CommentItem({ comment, currentUser, onDelete, onUpdate, pageSlug, compact = false, children }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [editContent, setEditContent] = useState(comment.content)
  const isOwner = currentUser?.id === comment.user_id
  const isAdmin = currentUser?.role === 'admin'

  const handleSave = async () => {
    if (!editContent.trim()) return
    // Keep edit mode open if the update failed so the edit isn't lost.
    const ok = await onUpdate(comment.id, editContent.trim())
    if (ok !== false) setEditing(false)
  }

  const avatar = compact ? 'w-7 h-7 text-xs' : 'w-9 h-9 text-sm'
  return (
    <div className={`flex gap-3.5 ${compact ? 'py-3' : 'py-5'}`}>
      <div className={`${avatar} rounded-full bg-primary-soft text-sidebar-active-text ring-1 ring-inset ring-primary/15 flex items-center justify-center font-semibold shrink-0`}>
        {((comment.display_name || comment.username) || '?')[0].toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          {comment.username ? (
            <Link
              to={`/u/${encodeURIComponent(comment.username)}`}
              className="text-sm font-medium text-text hover:underline"
            >
              {comment.display_name || comment.username}
            </Link>
          ) : (
            <span className="text-sm font-medium text-text">{comment.display_name || '?'}</span>
          )}
          <span className="text-xs text-text-tertiary">{parseServerTime(comment.created_at)?.toLocaleString()}</span>
          {comment.updated_at !== comment.created_at && (
            <span className="text-xs text-text-secondary">{t('comments.edited')}</span>
          )}
        </div>
        {editing ? (
          <div>
            <MentionAutocomplete
              value={editContent}
              onChange={setEditContent}
              onSubmit={handleSave}
              pageSlug={pageSlug}
              rows={3}
              className={TEXTAREA}
            />
            <div className="flex gap-2 mt-1">
              <button onClick={handleSave} className="text-xs px-3 py-1 bg-primary text-primary-text rounded hover:bg-primary-hover">{t('comments.save')}</button>
              <button onClick={() => { setEditing(false); setEditContent(comment.content) }} className="text-xs px-3 py-1 text-text-secondary hover:text-text">{t('comments.cancel')}</button>
            </div>
          </div>
        ) : (
          <div
            className="text-sm text-text"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(renderMentionsOnly(comment.content)),
            }}
          />
        )}
        {!editing && (
          <div className="flex flex-wrap gap-x-3 mt-0.5 empty:hidden">
            {children}
            {isOwner && (
              <button onClick={() => setEditing(true)} className={ACTION}>{t('comments.edit')}</button>
            )}
            {(isOwner || isAdmin) && (
              <button onClick={() => onDelete(comment)} className="inline-flex items-center min-h-6 text-xs text-text-secondary hover:text-red-500">{t('comments.delete')}</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function ReplyForm({ pageSlug, onPost, onCancel }) {
  const { t } = useTranslation()
  const [content, setContent] = useState('')
  const [posting, setPosting] = useState(false)
  const [failed, setFailed] = useState(false)
  const ref = useRef(null)
  const errorId = useId()

  useEffect(() => { ref.current?.focus() }, [])

  const submit = async () => {
    if (!content.trim() || posting) return
    setPosting(true)
    setFailed(false)
    const ok = await onPost(content.trim())
    setPosting(false)
    if (ok) onCancel()
    else setFailed(true)
  }

  return (
    <div className="pb-4">
      <MentionAutocomplete
        value={content}
        onChange={setContent}
        onSubmit={submit}
        pageSlug={pageSlug}
        textareaRef={ref}
        aria-label={t('comments.reply')}
        aria-describedby={failed ? errorId : undefined}
        placeholder={t('comments.replyPlaceholder')}
        rows={2}
        className={TEXTAREA}
      />
      {failed && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{t('comments.postFailed')}</p>
      )}
      <div className="flex justify-end gap-2 mt-2">
        <button type="button" onClick={onCancel} className="text-xs px-3 py-1 text-text-secondary hover:text-text">{t('comments.cancel')}</button>
        <button
          type="button"
          onClick={submit}
          disabled={posting || !content.trim()}
          className="text-xs px-3 py-1 bg-primary text-primary-text rounded hover:bg-primary-hover disabled:opacity-50"
        >
          {posting ? t('comments.posting') : t('comments.postReply')}
        </button>
      </div>
    </div>
  )
}

function Thread({ thread, slug, user, canWrite, placed, flashing, freshlyResolved, onDelete, onUpdate, onReply, onResolve, onShowQuote, threadRef }) {
  const { t } = useTranslation()
  const [replying, setReplying] = useState(false)
  const { root, replies } = thread
  const resolved = Boolean(root.resolved_at)
  const itemProps = { currentUser: user, onDelete, onUpdate, pageSlug: slug }

  return (
    <div
      ref={threadRef}
      data-thread-id={root.id}
      className={`comment-thread${resolved ? ' is-resolved' : ''}${flashing ? ' is-flashing' : ''}`}
    >
      {resolved && (
        <div className="comment-thread-resolved">
          <span className={`resolved-stamp${freshlyResolved ? ' is-fresh' : ''}`}>{t('comments.resolvedStamp')}</span>
          {root.resolved_by_name && (
            <span className="text-xs text-text-tertiary">{t('comments.resolvedBy', { name: root.resolved_by_name })}</span>
          )}
        </div>
      )}
      {root.anchor && (
        <div className="pt-5">
          {/* Resolved threads no longer mark the page, so their quote is just a record. */}
          {resolved
            ? <QuoteClip anchor={root.anchor} />
            : <QuoteClip anchor={root.anchor} missing={!placed} onClick={() => onShowQuote(root.id)} />}
        </div>
      )}
      <CommentItem comment={root} {...itemProps}>
        {canWrite && !resolved && (
          <button onClick={() => setReplying(true)} className={ACTION}>{t('comments.reply')}</button>
        )}
        {canWrite && (
          <button onClick={() => onResolve(root.id, !resolved)} className={ACTION}>
            {resolved ? t('comments.reopen') : t('comments.resolve')}
          </button>
        )}
      </CommentItem>
      {(replies.length > 0 || replying) && (
        <div className="comment-replies">
          {replies.map((r) => <CommentItem key={r.id} comment={r} compact {...itemProps} />)}
          {replying && (
            <ReplyForm pageSlug={slug} onPost={(content) => onReply(root.id, content)} onCancel={() => setReplying(false)} />
          )}
        </div>
      )}
    </div>
  )
}

export default function Comments({ slug, canWrite = false }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const comments = useComments((s) => s.comments)
  const total = useComments((s) => s.total)
  const loaded = useComments((s) => s.loaded)
  const placed = useComments((s) => s.placed)
  const focusRequest = useComments((s) => s.focusRequest)
  const { load, post, update, remove, setResolved, focus } = useComments.getState()
  const [newComment, setNewComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const [flashId, setFlashId] = useState(null)
  // The stamp lands with motion only on the thread just resolved here.
  const [freshlyResolvedId, setFreshlyResolvedId] = useState(null)
  const threadEls = useRef(new Map())

  useEffect(() => { load(slug) }, [slug, load])
  useLiveComments(slug)

  const threads = useMemo(() => groupThreads(comments), [comments])
  const openThreads = threads.filter((th) => !th.root.resolved_at)
  const resolvedThreads = threads.filter((th) => th.root.resolved_at)

  // A click on a marked passage in the page brings its thread into view.
  // Each request is handled once; the list reloading must not replay it.
  const handledFocus = useRef(null)
  useEffect(() => {
    if (focusRequest?.target !== 'thread' || handledFocus.current === focusRequest) return
    const target = threads.find((th) => th.root.id === focusRequest.id)
    if (!target) return
    handledFocus.current = focusRequest
    if (target.root.resolved_at) setShowResolved(true)
    setFlashId(focusRequest.id)
  }, [focusRequest, threads])

  useEffect(() => {
    if (flashId == null) return
    const timer = setTimeout(() => setFlashId(null), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flashId])

  useEffect(() => {
    if (flashId == null) return
    threadEls.current.get(flashId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [flashId, showResolved])

  const attempt = async (fn, failure) => {
    setActionError('')
    try {
      await fn()
      return true
    } catch {
      setActionError(t(failure))
      return false
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!newComment.trim() || submitting) return
    setSubmitting(true)
    // Keep the draft in the textarea on failure so the user doesn't lose it.
    if (await attempt(() => post({ content: newComment.trim() }), 'comments.postFailed')) setNewComment('')
    setSubmitting(false)
  }

  const handleDelete = async (comment) => {
    const hasReplies = threads.some((th) => th.root.id === comment.id && th.replies.length > 0)
    const title = t(hasReplies ? 'comments.confirmDeleteThread' : 'comments.confirmDelete')
    if (!(await askConfirm({ title, confirmLabel: t('comments.delete'), variant: 'danger' }))) return
    await attempt(() => remove(comment.id), 'comments.deleteFailed')
  }

  const handleUpdate = (id, content) => attempt(() => update(id, content), 'comments.updateFailed')
  // The reply form shows its own failure next to the field.
  const handleReply = async (parentId, content) => {
    try {
      await post({ content, parent_id: parentId })
      return true
    } catch {
      return false
    }
  }
  const handleResolve = async (id, resolved) => {
    if (await attempt(() => setResolved(id, resolved), 'comments.resolveFailed')) {
      setFreshlyResolvedId(resolved ? id : null)
    }
  }

  const renderThread = (thread) => (
    <Thread
      key={thread.root.id}
      thread={thread}
      slug={slug}
      user={user}
      canWrite={canWrite}
      placed={placed.includes(thread.root.id)}
      flashing={flashId === thread.root.id}
      freshlyResolved={freshlyResolvedId === thread.root.id}
      onDelete={handleDelete}
      onUpdate={handleUpdate}
      onReply={handleReply}
      onResolve={handleResolve}
      onShowQuote={(id) => focus(id, 'quote')}
      threadRef={(el) => {
        if (el) threadEls.current.set(thread.root.id, el)
        else threadEls.current.delete(thread.root.id)
      }}
    />
  )

  return (
    <section className="pt-10 border-t border-hairline">
      <h3 className="text-base font-semibold text-text mb-4">
        {total > 0 ? t('comments.titleCount', { count: total }) : t('comments.title')}
      </h3>

      {!loaded ? (
        <div className="text-sm text-text-secondary">{t('common.loading')}</div>
      ) : (
        <>
          {openThreads.length > 0 && (
            <div className="divide-y divide-hairline mb-6">{openThreads.map(renderThread)}</div>
          )}

          {resolvedThreads.length > 0 && (
            <div className="mb-6">
              <button
                type="button"
                onClick={() => setShowResolved((v) => !v)}
                aria-expanded={showResolved}
                className="resolved-toggle"
              >
                {showResolved
                  ? t('comments.hideResolved')
                  : t('comments.showResolved', { count: resolvedThreads.length })}
              </button>
              {showResolved && (
                <div className="divide-y divide-hairline mt-2">{resolvedThreads.map(renderThread)}</div>
              )}
            </div>
          )}

          {actionError && (
            <div className="mb-3 text-sm text-red-600 dark:text-red-400" role="alert">
              {actionError}
            </div>
          )}

          {user?.anonymous ? (
            <div className="text-sm text-text-secondary text-center py-2">
              {t('comments.signInToReply')}
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <MentionAutocomplete
                value={newComment}
                onChange={setNewComment}
                onSubmit={() => handleSubmit({ preventDefault: () => {} })}
                pageSlug={slug}
                placeholder={t('comments.placeholder')}
                rows={3}
                className="w-full px-4 py-3 border border-border bg-surface text-text rounded-2xl text-[15px] leading-relaxed shadow-xs placeholder:text-text-tertiary outline-none transition-[border-color,box-shadow] duration-200 focus:border-primary focus:ring-4 focus:ring-primary/15 resize-none"
              />
              <div className="flex justify-end mt-3">
                <button
                  type="submit"
                  disabled={submitting || !newComment.trim()}
                  className="btn-primary"
                >
                  {submitting ? t('comments.posting') : t('comments.post')}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  )
}
