import React, { useEffect, useEffectEvent, useState, useRef, useCallback, useMemo } from 'react'
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../store/usePages'
import useTags from '../store/useTags'
import useBookmarks from '../store/useBookmarks'
import useAuth from '../store/useAuth'
import usePermissions, { canEdit, canManageAcl } from '../store/usePermissions'
import useSettings from '../store/useSettings'
import { AuthorChip, PageBody } from '../components/Viewer/PageParts'
import TableOfContents from '../components/Viewer/TableOfContents'
import TocDrawer from '../components/Viewer/TocDrawer'
import Comments from '../components/Comments'
import InlineCommentComposer from '../components/InlineCommentComposer'
import useComments from '../store/useComments'
import ConfirmDialog from '../components/ConfirmDialog'
import AclManager from '../components/AclManager'
import { ReviewBanner, ReviewSettingsDialog } from '../components/PageReview'
import PageThanks from '../components/PageThanks'
import { stripBrTags } from '../lib/markdown'
import api from '../api/client'
import { IS_DEMO } from '../lib/demoApi'
import { countDescendants } from '../lib/pageTree'
import useDismiss from '../hooks/useDismiss'
import { usePageEditors } from '../hooks/usePresence'
import { EditorsInline } from '../components/EditingPresence'
import { holdScroll, readReadingRatio, scrollToBodyRatio } from '../lib/scrollPosition'
import { handOffPage, receivePage, showPage } from '../lib/pageHandoff'

// Walk the sidebar tree to find the chain of ancestors for a slug so the
// header can render breadcrumbs without an extra request.
function findAncestors(nodes, slug, trail = []) {
  for (const n of nodes || []) {
    if (n.slug === slug) return trail
    const hit = findAncestors(n.children, slug, [...trail, n])
    if (hit) return hit
  }
  return null
}

// Rough reading-time estimate: ~230 wpm for space-delimited scripts and
// ~450 chars/min for CJK, which has no word separators.
function readingMinutes(md) {
  if (!md) return 1
  const text = md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`[\]()|:-]/g, ' ')
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length
  const words = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / 230 + cjk / 450))
}

// Icons for the "more actions" menu (24×24 stroke paths).
const MENU_ICONS = {
  history: <path d="M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
  watch: <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>,
  link: <><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" /></>,
  globe: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20" /></>,
  key: <path d="M12 11c0-1.1.9-2 2-2h.01M12 11c0-1.1-.9-2-2-2H9.99M12 11v3m0 0v.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2h-3.17a2 2 0 01-1.42-.59l-1.17-1.17A2 2 0 0011.83 4H10.17a2 2 0 00-1.41.59L7.59 5.76A2 2 0 016.17 6.35H5a2 2 0 00-2 2v10a2 2 0 002 2z" />,
  review: <><path d="M9 12l2 2 4-4" /><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></>,
  duplicate: <><path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" /><path d="M14 3v6h6M12 12v6M9 15h6" /></>,
  download: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
  export: <path d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />,
  print: <path d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6z" />,
  trash: <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />,
}

function ReadingProgress() {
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

export default function PageView() {
  const { t, i18n } = useTranslation()
  const { slug } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  // 從編輯頁回來時接著停在剛才的段落；saved 表示是存檔回來的。
  // 存成 state 是因為下面會清掉 history state。
  const [returnTo] = useState(() => location.state?.scrollRatio)
  const [justSaved] = useState(() => !!location.state?.saved)
  // 編輯頁交回來的頁面先畫出來，背景再重新抓，不先閃一下骨架和淡入
  const [arrival] = useState(() => receivePage(location.state?.handoff, slug))
  const bodyRef = useRef(null)
  const getPage = usePages((s) => s.getPage)
  const deletePage = usePages((s) => s.deletePage)
  const fetchTree = usePages((s) => s.fetchTree)
  const createPage = usePages((s) => s.createPage)
  const tree = usePages((s) => s.tree)
  const { pageTags, fetchPageTags, addTag, removeTag } = useTags()
  const { checkBookmark, addBookmark, removeBookmark, fetchBookmarks } = useBookmarks()
  const { user } = useAuth()
  const seedPermission = usePermissions((s) => s.seed)
  const siteName = useSettings((s) => s.site_name)
  const [page, setPage] = useState(arrival?.page ?? null)
  const [loading, setLoading] = useState(!arrival)
  const [bookmarked, setBookmarked] = useState(arrival?.bookmarked ?? false)
  const [watching, setWatching] = useState(arrival?.watching ?? false)
  const [watcherCount, setWatcherCount] = useState(arrival?.watcherCount ?? 0)
  const [newTag, setNewTag] = useState('')
  const [showTagInput, setShowTagInput] = useState(false)
  const [backlinks, setBacklinks] = useState(arrival?.backlinks ?? [])
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)
  const [publicConfirmOpen, setPublicConfirmOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [aclManagerOpen, setAclManagerOpen] = useState(false)
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false)
  const [toast, setToast] = useState('')
  const [copying, setCopying] = useState(false)
  const [headings, setHeadings] = useState([])
  const [tocDrawerOpen, setTocDrawerOpen] = useState(false)

  // 手上已經是這一頁時，重新抓的期間照樣顯示，不換成骨架
  const waiting = loading && page?.slug !== slug
  const viewSnapshot = () => ({ page, bookmarked, watching, watcherCount, backlinks })
  useEffect(() => showPage(viewSnapshot))

  const handleHeadings = useCallback((items) => setHeadings(items), [])

  // Inline comments: open threads mark their quotes in the body, and a
  // selection in the body can start a new thread.
  const comments = useComments((s) => s.comments)
  const focusRequest = useComments((s) => s.focusRequest)
  const { setPlaced, focus, post: postComment } = useComments.getState()
  const [quoteSelection, setQuoteSelection] = useState(null)
  const annotations = useMemo(
    () => comments
      .filter((c) => c.parent_id == null && c.anchor && !c.resolved_at)
      .map((c) => ({ id: c.id, anchor: c.anchor })),
    [comments],
  )
  const openThread = useCallback((id) => focus(id, 'thread'), [focus])
  const postInlineComment = useCallback(async (content, anchor) => {
    const created = await postComment({ content, anchor })
    focus(created.id, 'quote')
  }, [postComment, focus])

  // Auto-dismiss toast after 2.5s
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), 2500)
    return () => clearTimeout(id)
  }, [toast])

  // 檢視頁的排版和編輯器很像，儲存後不提示的話看起來像什麼都沒發生。
  // 用完清掉 history state，重新整理或返回這頁時才不會再提示、再跳一次。
  const settleArrival = useEffectEvent(() => {
    if (justSaved) setToast(t('pageView.toast.saved'))
    navigate(location.pathname, { replace: true, state: null })
  })
  useEffect(() => {
    if (waiting || returnTo == null) return
    settleArrival()
    const body = bodyRef.current
    return holdScroll(body, () => scrollToBodyRatio(body, returnTo))
  }, [waiting, returnTo])

  useDismiss(menuRef, menuOpen, () => setMenuOpen(false))

  const isGuest = !!user?.anonymous
  const editors = usePageEditors(slug, !isGuest)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        // Bookmarks and watch are personal endpoints that 401 for the
        // synthetic guest. Skip the calls entirely instead of relying on
        // .catch(), so we don't paint a transient UI state and don't make
        // the network panel show spurious 401s on every page load.
        const personalPromises = isGuest
          ? [Promise.resolve(false), Promise.resolve({ data: { watching: false, watcher_count: 0 } })]
          : [
              checkBookmark(slug),
              api.get(`/pages/${slug}/watch`).catch(() => ({ data: { watching: false, watcher_count: 0 } })),
            ]
        const [pageData, , isBookmarked, backlinksRes, watchRes] = await Promise.all([
          getPage(slug),
          fetchPageTags(slug),
          personalPromises[0],
          api.get(`/pages/${slug}/backlinks`).catch(() => ({ data: [] })),
          personalPromises[1],
        ])
        if (!cancelled) {
          setPage(pageData)
          seedPermission(slug, pageData?.effective_permission)
          setBookmarked(isBookmarked)
          setWatching(watchRes.data.watching)
          setWatcherCount(watchRes.data.watcher_count || 0)
          setBacklinks(Array.isArray(backlinksRes.data) ? backlinksRes.data : (backlinksRes.data?.items || []))
        }
      } catch {
        if (!cancelled) navigate('/')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [slug, getPage, fetchPageTags, checkBookmark, navigate, isGuest])

  const watchBusy = useRef(false)
  const bookmarkBusy = useRef(false)

  const handleToggleWatch = async () => {
    // Guard against double-clicks: a second request in flight can desync
    // watching/watcherCount from the server.
    if (watchBusy.current) return
    watchBusy.current = true
    try {
      if (watching) {
        await api.delete(`/pages/${slug}/watch`)
        setWatching(false)
        setWatcherCount((c) => Math.max(0, c - 1))
      } else {
        await api.post(`/pages/${slug}/watch`)
        setWatching(true)
        setWatcherCount((c) => c + 1)
      }
    } catch (err) {
      console.error('Toggle watch failed:', err)
    } finally {
      watchBusy.current = false
    }
  }

  const handleDelete = async () => {
    setDeleteConfirmOpen(false)
    await deletePage(slug)
    await fetchTree()
    navigate('/')
  }

  const handleToggleBookmark = async () => {
    if (bookmarkBusy.current) return
    bookmarkBusy.current = true
    try {
      if (bookmarked) {
        await removeBookmark(slug)
      } else {
        await addBookmark(slug)
      }
      setBookmarked(!bookmarked)
      fetchBookmarks()
    } finally {
      bookmarkBusy.current = false
    }
  }

  const handleAddTag = async (e) => {
    e.preventDefault()
    if (!newTag.trim()) return
    await addTag(slug, newTag.trim())
    setNewTag('')
    setShowTagInput(false)
  }

  const setReview = useCallback((review) => {
    setPage((p) => (p ? { ...p, review } : p))
  }, [])

  const handleVerify = async () => {
    try {
      const res = await api.post(`/pages/${slug}/review/verify`)
      setReview(res.data)
      setToast(t('review.verifiedToast'))
    } catch {
      setToast(t('review.verifyFailed'))
    }
  }

  const handleCopyPublicLink = async () => {
    const link = `${window.location.origin}/page/${slug}`
    try {
      await navigator.clipboard.writeText(link)
      setToast(t('pageView.toast.publicCopied'))
    } catch {
      setToast(link)
    }
  }

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(stripBrTags(page.content_md ?? ''))
      setToast(t('pageView.toast.markdownCopied'))
    } catch {
      setToast(t('pageView.toast.copyFailed'))
    }
  }

  const handleCopyPage = async () => {
    if (copying) return
    setCopying(true)
    try {
      const copy = await createPage({
        title: t('pageView.copyTitle', { title: page.title }),
        content_md: page.content_md,
      })
      await fetchTree()
      navigate(`/page/${copy.slug}/edit`)
    } catch {
      setToast(t('pageView.toast.copyPageFailed'))
      setCopying(false)
    }
  }

  const handleDownloadMarkdown = () => {
    const blob = new Blob([stripBrTags(page.content_md ?? '')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${page.slug}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // Defer revoke: some browsers start the download asynchronously after
    // click(), and revoking the blob URL too early can cancel it.
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const setVisibility = async (isPublic) => {
    setPublicConfirmOpen(false)
    try {
      await api.put(`/pages/${slug}`, { is_public: isPublic })
      setPage((p) => ({ ...p, is_public: isPublic }))
      setToast(t(isPublic ? 'pageView.toast.nowPublic' : 'pageView.toast.nowPrivate'))
    } catch (err) {
      console.error('Failed to change visibility:', err)
      setToast(t('pageView.toast.visibilityFailed'))
    }
  }

  useEffect(() => {
    if (page?.title) {
      document.title = `${page.title} - ${siteName}`
    } else {
      document.title = siteName
    }
    return () => { document.title = siteName }
  }, [page?.title, siteName])

  if (waiting) {
    return (
      <div className="page-frame page-frame--rail page-frame--reading" aria-busy="true" aria-label={t('common.loading')}>
        <div className="w-full">
          <div className="skeleton h-3 w-40 mb-6" />
          <div className="skeleton h-14 w-3/4 mb-5 rounded-xl" />
          <div className="skeleton h-3.5 w-72 mb-12" />
          {[100, 94, 97, 62, 0, 91, 98, 74].map((w, i) => (
            <div key={i} className={w ? 'skeleton h-3.5 mb-4' : 'h-6'} style={{ width: `${w}%` }} />
          ))}
        </div>
        <div className="hidden lg:block space-y-3 pt-2">
          <div className="skeleton h-9 w-full rounded-[10px] mb-8" />
          {[70, 85, 60, 75].map((w, i) => <div key={i} className="skeleton h-3" style={{ width: `${w}%` }} />)}
        </div>
      </div>
    )
  }
  if (!page) return null

  const ancestors = findAncestors(tree, slug) || []
  const descendantCount = countDescendants(tree, slug)
  const minutes = readingMinutes(page.content_md)
  const updatedDate = new Date(page.updated_at)

  const permission = page.effective_permission
  const writable = canEdit(permission, user?.role)
  const editable = writable && !page.is_guide
  const canCreatePages = !isGuest && user?.role !== 'viewer'
  const manageable = canManageAcl(permission, user?.role)

  const quoted = (body) => <><div className="font-medium text-text mb-1">&quot;{page.title}&quot;</div><div>{body}</div></>
  const divider = <div className="border-t border-border my-1" />
  const menuItem = (icon, label, action, danger = false) => (
    <button
      onClick={() => { setMenuOpen(false); action() }}
      className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 ${danger ? 'text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30' : 'text-text hover:bg-surface-hover'}`}
    >
      <svg className={`w-4 h-4 ${danger ? '' : 'text-text-secondary'}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
        {MENU_ICONS[icon]}
      </svg>
      {label}
    </button>
  )

  const renderActions = (variant) => (
    <div className={`page-actions page-actions-${variant}`}>
      {editable && (
      <button
        onClick={() => navigate(`/page/${slug}/edit`, {
          state: {
            scrollRatio: readReadingRatio(),
            handoff: handOffPage(viewSnapshot()),
          },
        })}
        className="fab-btn fab-btn-primary"
        title={t('pageView.editTitle')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
        {t('pageView.edit')}
      </button>
      )}
      {!isGuest && (
        <button
          onClick={handleToggleBookmark}
          className={`fab-btn fab-btn-secondary !px-0 w-9 ${bookmarked ? '!text-amber-500' : ''}`}
          title={bookmarked ? t('pageView.removeBookmark') : t('pageView.addBookmark')}
          aria-label={bookmarked ? t('pageView.removeBookmark') : t('pageView.addBookmark')}
          aria-pressed={bookmarked}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill={bookmarked ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
            className={bookmarked ? 'animate-pop' : ''}
          >
            <path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z" />
          </svg>
        </button>
      )}
      <div className="relative" ref={menuRef}>
        <button
          onClick={() => setMenuOpen(!menuOpen)}
          className="fab-btn fab-btn-secondary !px-0 w-9"
          title={t('pageView.moreActions')}
          aria-label={t('pageView.moreActions')}
          aria-expanded={menuOpen}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="5" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="12" cy="19" r="1.5" />
          </svg>
        </button>
        {menuOpen && (
          <div className={`page-actions-menu page-actions-menu-${variant}`}>
            {menuItem('history', t('pageView.history'), () => navigate(`/page/${slug}/versions`))}
            {!isGuest && menuItem('watch', watching ? t('pageView.unwatch') : t('pageView.watch'), handleToggleWatch)}
            {manageable && <>
              {divider}
              {page.is_public ? <>
                {menuItem('link', t('pageView.copyPublicLink'), handleCopyPublicLink)}
                {menuItem('lock', t('pageView.makePrivate'), () => setVisibility(false))}
              </> : menuItem('globe', t('pageView.makePublic'), () => setPublicConfirmOpen(true))}
              {menuItem('key', t('pageView.managePermissions'), () => setAclManagerOpen(true))}
              {menuItem('review', t('review.settings'), () => setReviewDialogOpen(true))}
            </>}
            {divider}
            {menuItem('copy', t('pageView.copyMarkdown'), handleCopyMarkdown)}
            {page.is_guide && canCreatePages && menuItem('duplicate', t('pageView.copyToNewPage'), handleCopyPage)}
            {menuItem('download', t('pageView.downloadMarkdown'), handleDownloadMarkdown)}
            {/* Server-rendered export; the static demo has no server. */}
            {!IS_DEMO && menuItem('export', t('pageView.exportHtml'), () => window.open(`/api/export/page/${slug}?format=html`, '_blank'))}
            {menuItem('print', t('pageView.printOrPdf'), () => window.print())}
            {writable && <>
              {divider}
              {menuItem('trash', t('pageView.delete'), () => setDeleteConfirmOpen(true), true)}
            </>}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <>
    <ReadingProgress />
    <div className="page-frame page-frame--rail page-frame--reading">
      <article className={`min-w-0 w-full${arrival?.page.slug === slug ? '' : ' animate-enter'}`}>
        <header className="mb-10 sm:mb-12">
          {/* Breadcrumbs. 手機上把編輯、收藏、更多放在同一列，正文才能早一點出現 */}
          <div className="flex items-start justify-between gap-3 mb-5">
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
            <div className="lg:hidden no-print shrink-0">
              {renderActions('inline')}
            </div>
          </div>

          <h1 className="font-display text-[2.6rem] sm:text-[3.6rem] leading-[1.02] tracking-[-0.025em] text-text text-balance break-words">
            {page.title}
          </h1>

          {/* Meta */}
          <div className="mt-6 flex items-center flex-wrap gap-x-5 gap-y-2 text-[13px] text-text-secondary">
            {page.author_name && <AuthorChip name={page.author_name} username={page.author_username} />}
            <time dateTime={page.updated_at} title={updatedDate.toLocaleString()}>
              {t('pageView.updated', { date: updatedDate.toLocaleDateString(i18n.resolvedLanguage || undefined, { year: 'numeric', month: 'short', day: 'numeric' }) })}
            </time>
            <span>{t('pageView.readingTime', { count: minutes })}</span>
            <span className="max-sm:hidden">{t('common.views', { count: page.view_count })}</span>
            {watcherCount > 0 && (
              <span>{t('pageView.watchingCount', { count: watcherCount })}</span>
            )}
            <EditorsInline editors={editors} />
          </div>

          <ReviewBanner review={page.review} writable={writable} onVerify={handleVerify} />

          {/* Tags */}
          {(pageTags.length > 0 || !isGuest) && (
            <div className="flex flex-wrap items-center gap-1.5 mt-5">
              {pageTags.map((tag) => (
                <span key={tag.id} className="group/tag inline-flex items-center gap-1 h-7 pl-2.5 pr-2 text-xs font-medium bg-primary-soft text-sidebar-active-text rounded-full ring-1 ring-inset ring-primary/15">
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
          )}
        </header>

        <div ref={bodyRef} data-reading-body>
          <PageBody
            page={page}
            onHeadings={handleHeadings}
            annotations={annotations}
            activeAnnotationId={focusRequest?.id ?? null}
            focusAnnotation={focusRequest}
            onAnnotationClick={openThread}
            onAnnotationsPlaced={setPlaced}
            onQuoteSelect={writable && !isGuest ? setQuoteSelection : undefined}
          />
        </div>
        {writable && !isGuest && (
          <InlineCommentComposer selection={quoteSelection} pageSlug={slug} onPost={postInlineComment} />
        )}

        <PageThanks
          key={page.id}
          slug={slug}
          authorName={page.author_name}
          thanks={page.thanks}
          onError={setToast}
        />

        {/* Backlinks */}
        {backlinks.length > 0 && (
          <section className="mt-16 pt-8 border-t border-hairline no-print">
            <h3 className="eyebrow mb-4">
              {t('pageView.linkedFrom', { count: backlinks.length })}
            </h3>
            <ul className="grid sm:grid-cols-2 gap-x-8">
              {backlinks.map((bl) => (
                <li key={bl.id} className="border-b border-hairline">
                  <Link
                    to={`/page/${bl.slug}`}
                    className="block py-2.5 text-[15px] text-text underline decoration-primary decoration-2 underline-offset-[0.28em] hover:bg-primary-soft truncate"
                  >
                    {bl.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Discussion */}
        <div className="no-print mt-16">
          <Comments slug={slug} canWrite={writable && !isGuest} />
        </div>
      </article>

      {/* Right rail: actions pinned above TOC so Edit has one consistent home */}
      <aside className="hidden lg:block no-print">
        <div className="page-right-rail">
          <div className="page-action-dock-wrap">
            {renderActions('dock')}
          </div>
          <TableOfContents headings={headings} />
        </div>
      </aside>

      {/* Mobile TOC drawer */}
      <TocDrawer
        headings={headings}
        open={tocDrawerOpen}
        onOpen={() => setTocDrawerOpen(true)}
        onClose={() => setTocDrawerOpen(false)}
      />

      <ConfirmDialog
        open={publicConfirmOpen}
        title={t('pageView.confirm.makePublicTitle')}
        description={quoted(t('pageView.confirm.makePublicBody'))}
        confirmLabel={t('pageView.confirm.makePublicLabel')}
        cancelLabel={t('pageView.confirm.cancel')}
        onConfirm={() => setVisibility(true)}
        onCancel={() => setPublicConfirmOpen(false)}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={t('pageView.confirm.deleteTitle')}
        description={
          <>
            {quoted(t('pageView.confirm.deleteBody'))}
            {descendantCount > 0 && (
              <div className="mt-1">{t('pageView.confirm.deleteSubpages', { count: descendantCount })}</div>
            )}
          </>
        }
        confirmLabel={t('pageView.confirm.deleteLabel')}
        cancelLabel={t('pageView.confirm.cancel')}
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <AclManager
        slug={slug}
        open={aclManagerOpen}
        onClose={() => setAclManagerOpen(false)}
      />

      {writable && (
        <ReviewSettingsDialog
          open={reviewDialogOpen}
          slug={slug}
          review={page.review}
          onClose={() => setReviewDialogOpen(false)}
          onSaved={setReview}
        />
      )}

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-text text-bg text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl z-[110] animate-enter flex items-center gap-2">
          {toast}
        </div>
      )}
    </div>
    </>
  )
}
