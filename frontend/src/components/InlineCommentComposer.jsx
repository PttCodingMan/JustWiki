import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import MentionAutocomplete from './MentionAutocomplete'
import { QuoteClip } from './Comments'

const EDGE = 12
const BUTTON_GAP = 10
const PANEL_WIDTH = 360

// Touch browsers open their own copy/share menu above a selection, so the
// button goes below it there.
const prefersBelow = () => window.matchMedia?.('(pointer: coarse)').matches

function buttonPosition(rect) {
  const below = prefersBelow() || rect.top < 56
  return {
    top: window.scrollY + (below ? rect.bottom + BUTTON_GAP : rect.top - BUTTON_GAP),
    left: window.scrollX + Math.min(Math.max(rect.left + rect.width / 2, EDGE + 40), window.innerWidth - EDGE - 40),
    below,
  }
}

function panelPosition(rect) {
  const width = Math.min(PANEL_WIDTH, window.innerWidth - EDGE * 2)
  const left = Math.min(Math.max(rect.left, EDGE), window.innerWidth - width - EDGE)
  return { top: window.scrollY + rect.bottom + BUTTON_GAP, left: window.scrollX + left, width }
}

function PenIcon() {
  return (
    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  )
}

/**
 * The "comment on this" affordance for a text selection in the page body:
 * a small button beside the selection, then a composer anchored under it.
 * The composer keeps its own copy of the anchor, because typing in it
 * clears the page selection.
 */
export default function InlineCommentComposer({ selection, pageSlug, onPost }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(null)
  const [content, setContent] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const textareaRef = useRef(null)

  useEffect(() => {
    if (draft) textareaRef.current?.focus()
  }, [draft])

  const close = () => {
    setDraft(null)
    setContent('')
    setError('')
  }

  const submit = async () => {
    const text = content.trim()
    if (!text || posting) return
    setPosting(true)
    setError('')
    try {
      await onPost(text, draft.anchor)
      document.getSelection()?.removeAllRanges()
      close()
    } catch {
      setError(t('comments.postFailed'))
    } finally {
      setPosting(false)
    }
  }

  if (draft) {
    const pos = panelPosition(draft.rect)
    return createPortal(
      <div
        role="dialog"
        aria-label={t('inlineComments.composerLabel')}
        className="inline-composer no-print"
        style={{ top: pos.top, left: pos.left, width: pos.width }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
        }}
      >
        <QuoteClip anchor={draft.anchor} />
        <MentionAutocomplete
          value={content}
          onChange={setContent}
          onSubmit={submit}
          pageSlug={pageSlug}
          textareaRef={textareaRef}
          placeholder={t('inlineComments.placeholder')}
          rows={3}
          className="w-full mt-3 px-3 py-2 border border-border bg-surface text-text rounded-lg text-sm leading-relaxed placeholder:text-text-tertiary outline-none focus:border-primary focus:ring-4 focus:ring-primary/15 resize-none"
        />
        {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="mt-3 flex items-center justify-end gap-2">
          <button type="button" onClick={close} className="text-sm px-3 py-1.5 text-text-secondary hover:text-text">
            {t('comments.cancel')}
          </button>
          <button type="button" onClick={submit} disabled={posting || !content.trim()} className="btn-primary">
            {posting ? t('comments.posting') : t('comments.post')}
          </button>
        </div>
      </div>,
      document.body,
    )
  }

  if (!selection) return null
  const pos = buttonPosition(selection.rect)
  return createPortal(
    <button
      type="button"
      className={`inline-comment-trigger no-print${pos.below ? ' is-below' : ''}`}
      style={{ top: pos.top, left: pos.left }}
      // Pressing the button must not collapse the selection it acts on.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setDraft(selection)}
      aria-label={t('inlineComments.composerLabel')}
    >
      <PenIcon />
      <span aria-hidden="true">{t('inlineComments.trigger')}</span>
    </button>,
    document.body,
  )
}
