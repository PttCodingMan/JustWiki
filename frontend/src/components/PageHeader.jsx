import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../store/usePages'
import useTags from '../store/useTags'
import useSettings from '../store/useSettings'
import { AuthorChip } from './Viewer/PageParts'
import { ReviewBanner } from './PageReview'
import { parseServerTime } from '../lib/format'
import { IS_STATIC } from '../lib/staticSite'

// 檢視頁的標題和編輯頁的標題欄位共用同一組字級與行高，切換時標題才不會跳
const PAGE_TITLE_CLASS = 'font-display text-[2.6rem] sm:text-[3.6rem] leading-[1.02] tracking-[-0.025em] text-text text-balance break-words'

// Walk the sidebar tree to find the chain of ancestors for a slug so the
// header can render breadcrumbs without an extra request.
function findAncestors(nodes, slug, trail = []) {
  for (const n of nodes || []) {
    if (n.slug === slug) return trail
    const found = findAncestors(n.children, slug, [...trail, n])
    if (found) return found
  }
  return null
}

export function PageTitle({ children }) {
  return <h1 className={PAGE_TITLE_CLASS}>{children}</h1>
}

/**
 * 編輯頁的標題欄位。用可編輯的 h1 而不是 input，換行、平衡斷行和檢視頁的標題完全一樣；
 * 只收純文字、不換行。Tab（不含 Shift）把焦點移進內文編輯器。
 */
export function EditableTitle({ value, onChange, editorRef, label, placeholder }) {
  const ref = useRef(null)
  // 不受控：打字時不重設內容，游標才不會跳；外部換掉標題（還原草稿、載入最新版）時才寫回
  useLayoutEffect(() => {
    if (ref.current.textContent !== value) ref.current.textContent = value
  }, [value])
  const insertPlainText = (text) => {
    document.execCommand('insertText', false, text.replace(/\s*[\r\n]+\s*/g, ' '))
  }
  return (
    <h1
      ref={ref}
      role="textbox"
      aria-label={label}
      aria-multiline="false"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-placeholder={placeholder}
      onInput={(e) => {
        const el = e.currentTarget
        // 刪光文字後瀏覽器常留下一個 <br>，:empty 就不成立、占位字出不來
        if (!el.textContent && el.firstChild) el.replaceChildren()
        onChange(el.textContent)
      }}
      className={`${PAGE_TITLE_CLASS} page-title-field`}
      // 標題只有一行：貼上的換行改成空格（plaintext-only 本身會保留換行）
      onPaste={(e) => {
        e.preventDefault()
        insertPlainText(e.clipboardData.getData('text/plain'))
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          editorRef.current?.focus()
        } else if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault()
          editorRef.current?.focus()
        }
      }}
    />
  )
}

function Breadcrumbs({ page, slug }) {
  const { t } = useTranslation()
  const tree = usePages((s) => s.tree)
  const siteName = useSettings((s) => s.site_name)
  const ancestors = findAncestors(tree, slug) || []
  return (
    <nav aria-label="Breadcrumb" className="flex items-center flex-wrap gap-x-1.5 gap-y-1 text-[13px] text-text-tertiary min-h-5 min-w-0 max-lg:pt-2">
      <Link to="/" className="hover:text-text transition-colors" aria-label={siteName}>
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
        </svg>
      </Link>
      {ancestors.map((a) => (
        <React.Fragment key={a.id}>
          <span aria-hidden="true" className="opacity-60">/</span>
          <Link to={`/page/${a.slug}`} className="hover:text-text transition-colors truncate max-w-[14rem]">{a.title}</Link>
        </React.Fragment>
      ))}
      {page.is_public && (
        <span
          title={t('pageView.publicTitle')}
          className="stamp-label ml-1.5"
        >
          {t('pageView.publicLabel').replace(/^\P{L}+/u, '')}
        </span>
      )}
    </nav>
  )
}

function PageTags({ slug, isGuest }) {
  const { t } = useTranslation()
  const { pageTags, addTag, removeTag } = useTags()
  const [newTag, setNewTag] = useState('')
  const [showTagInput, setShowTagInput] = useState(false)

  const handleAddTag = async (e) => {
    e.preventDefault()
    if (!newTag.trim()) return
    await addTag(slug, newTag.trim())
    setNewTag('')
    setShowTagInput(false)
  }

  if (pageTags.length === 0 && isGuest) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-5">
      {pageTags.map((tag) => (
        <span key={tag.name} className="group/tag inline-flex items-center gap-1 h-7 pl-2.5 pr-2 text-xs font-medium bg-primary-soft text-sidebar-active-text rounded-full ring-1 ring-inset ring-primary/15">
          <span className="opacity-50">#</span>{tag.name}
          {!isGuest && (
            <button
              onClick={() => removeTag(slug, tag.name)}
              className="w-4 h-4 -mr-0.5 flex items-center justify-center rounded-full opacity-40 group-hover/tag:opacity-100 hover:bg-primary/15 transition-opacity"
              title={t('pageView.removeTag')}
              aria-label={t('pageView.removeTag')}
            >
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </span>
      ))}
      {!isGuest && (showTagInput ? (
        <form onSubmit={handleAddTag} className="inline-flex">
          <input
            autoFocus
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onBlur={() => { if (!newTag.trim()) setShowTagInput(false) }}
            placeholder={t('pageView.tagPlaceholder')}
            className="h-7 text-xs px-3 border border-primary/50 rounded-full w-28 outline-none ring-2 ring-primary/15 bg-surface text-text"
          />
        </form>
      ) : (
        <button
          onClick={() => setShowTagInput(true)}
          className="h-7 text-xs px-2.5 text-text-tertiary hover:text-text border border-dashed border-border rounded-full hover:border-text-tertiary transition-colors"
        >
          {t('pageView.addTag')}
        </button>
      ))}
    </div>
  )
}

/**
 * 頁首：麵包屑（手機上和頁面按鈕同一列）、標題、作者與日期、審閱狀態、標籤。
 * 檢視頁和編輯頁共用，切換時正文以上的高度不變，正文就不會跳。
 * `editing` 時，手機上那一列會黏在頂端，捲動時儲存按鈕還按得到；黏性定位只在父元素裡有效，
 * 所以那一列放在 header 外面，直接屬於整篇內容。
 */
export default function PageHeader({ page, slug, title, actions, meta, isGuest, review, editing = false }) {
  const { t, i18n } = useTranslation()
  const updatedDate = parseServerTime(page.updated_at)
  // 部落格的文章以發布日期為主；更新日期同一天就不再寫一次
  const publishedDate = page.blog ? parseServerTime(page.blog.published_at) : null
  const day = (d) => d.toLocaleDateString(i18n.resolvedLanguage || undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  const showUpdated = updatedDate && !(publishedDate && day(publishedDate) === day(updatedDate))
  return (
    <>
    <div className={`flex items-start justify-between gap-3 mb-5${editing ? ' page-header-bar-editing' : ''}`}>
      <Breadcrumbs page={page} slug={slug} />
      <div className="lg:hidden no-print shrink-0">
        {actions}
      </div>
    </div>
    <header className="mb-10 sm:mb-12">
      {title}

      <div className="mt-6 flex items-center flex-wrap gap-x-5 gap-y-2 text-[13px] text-text-secondary">
        {page.author_name && !IS_STATIC && <AuthorChip name={page.author_name} username={page.author_username} />}
        {publishedDate && (
          <time dateTime={publishedDate.toISOString()} title={publishedDate.toLocaleString()}>
            {t('blog.publishedOn', { date: day(publishedDate) })}
          </time>
        )}
        {showUpdated && (
          <time dateTime={page.updated_at} title={updatedDate.toLocaleString()}>
            {t('pageView.updated', { date: day(updatedDate) })}
          </time>
        )}
        {meta}
      </div>

      <ReviewBanner review={page.review} writable={review.writable} onVerify={review.onVerify} />

      <PageTags slug={slug} isGuest={isGuest} />
    </header>
    </>
  )
}

/** Thin bar at the top of the scrolling page showing how far the reader is. */
export function ReadingProgress() {
  const barRef = useRef(null)
  useEffect(() => {
    const scroller = barRef.current?.closest('main')
    if (!scroller) return
    let frame = 0
    const update = () => {
      frame = 0
      const max = scroller.scrollHeight - scroller.clientHeight
      const ratio = max > 0 ? Math.min(1, scroller.scrollTop / max) : 0
      if (barRef.current) barRef.current.style.transform = `scaleX(${ratio})`
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <div className="sticky -top-6 sm:-top-10 z-20 h-0 -mx-4 sm:-mx-8 no-print" aria-hidden="true">
      <div
        ref={barRef}
        className="h-[2px] origin-left bg-primary"
        style={{ transform: 'scaleX(0)', transition: 'transform 0.1s linear' }}
      />
    </div>
  )
}
