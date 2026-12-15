import { useEffect, useEffectEvent, useState, useCallback, useRef } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../store/usePages'
import useTags from '../store/useTags'
import useAuth from '../store/useAuth'
import { canEdit } from '../store/usePermissions'
import Editor from '../components/Editor/Editor'
import { EditorModals } from '../components/Editor/EditorChrome'
import { Notice } from '../components/ui'
import MarkdownViewer from '../components/Viewer/MarkdownViewer'
import TableOfContents from '../components/Viewer/TableOfContents'
import TocDrawer from '../components/Viewer/TocDrawer'
import PageHeader, { EditableTitle, ReadingProgress } from '../components/PageHeader'
import PublishDateField from '../components/Blog/PublishDateField'
import { fromLocalInput, toLocalInput } from '../lib/publishDate'
import api from '../api/client'
import useUnsavedWarning, { confirmDiscard } from '../hooks/useUnsavedWarning'
import { useMediaPicker, useMindmapBlock, useSaveShortcut } from '../hooks/useEditorPage'
import useDraftAutosave from '../hooks/useDraftAutosave'
import { askConfirm } from '../lib/askConfirm'
import { useEditingHeartbeat } from '../hooks/usePresence'
import { EditorsNotice } from '../components/EditingPresence'
import { clearDraft, loadDraft } from '../lib/drafts'
import { migrateLegacyDrafts } from '../lib/legacyDrafts'
import { stripBrTags } from '../lib/markdown'
import { formatShortcut } from '../lib/shortcut'
import { holdScroll, readReadingAnchor, scrollToReadingAnchor } from '../lib/scrollPosition'
import { handOffPage, receivePage, showPage } from '../lib/pageHandoff'

// Mirrors MAX_TITLE_LENGTH in backend/app/schemas.py.
const MAX_TITLE_LENGTH = 500

// Whether unsaved edits are at least safe as a server draft.
const SYNC_NOTE = {
  saved: 'pageEdit.status.draftSaved',
  failed: 'pageEdit.status.unsynced',
}

// 公開頁面的警告在手機上浮在底部（沒有右欄可放），看過一陣子就收起來，不一直擋住正文
const PUBLIC_NOTE_MS = 6000

export default function PageEdit() {
  const { t } = useTranslation()
  const { slug } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  // 從檢視頁按編輯進來時，接著停在剛才讀到的段落
  const [returnTo] = useState(() => location.state?.scrollAnchor)
  // 檢視頁交過來的頁面直接開始編輯，背景再重新抓，不先閃一下骨架
  const [arrival] = useState(() => receivePage(location.state?.handoff, slug))
  const getPage = usePages((s) => s.getPage)
  const updatePage = usePages((s) => s.updatePage)
  const fetchTree = usePages((s) => s.fetchTree)
  const { fetchPageTags } = useTags()
  const { user } = useAuth()
  const [page, setPage] = useState(arrival?.page ?? null)
  const [title, setTitle] = useState(arrival?.page.title ?? '')
  const [content, setContent] = useState(arrival?.page.content_md ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(null)  // { currentVersion } on 409
  const [published, setPublished] = useState(toLocalInput(arrival?.page.published_at))
  const [original, setOriginal] = useState({
    title: arrival?.page.title ?? '', content: arrival?.page.content_md ?? '', published: toLocalInput(arrival?.page.published_at),
  })
  // Local draft found on load that differs from the server copy; the user
  // chooses to restore or discard it. Autosave pauses until they do.
  const [draftOffer, setDraftOffer] = useState(null)
  // Slug whose server draft has been checked. Autosave waits for it, or the
  // first keystrokes could overwrite a draft that hasn't been offered yet.
  const [draftCheckedFor, setDraftCheckedFor] = useState(null)
  // Bumped to remount the (uncontrolled) editor with restored content.
  const [editorEpoch, setEditorEpoch] = useState(0)
  const editorKey = `${slug}:${editorEpoch}`
  // Milkdown 是非同步建立的；建好前在同一個位置顯示同樣的內文，文字才不會消失一下
  const [readyEditor, setReadyEditor] = useState(null)
  const editorReady = readyEditor === editorKey
  const baseVersionRef = useRef(arrival?.page.version ?? null)
  const editorRef = useRef(null)
  const dockRef = useRef(null)
  const inlineActionsRef = useRef(null)
  const paperRef = useRef(null)
  const [headings, setHeadings] = useState([])
  const [tocDrawerOpen, setTocDrawerOpen] = useState(false)
  const [publicNoteShown, setPublicNoteShown] = useState(true)
  // 跳出內文後接著到儲存按鈕；寬螢幕在右欄，窄螢幕在頁首那一列
  const handleEditorTabOut = useCallback(() => {
    const toolbar = [dockRef.current, inlineActionsRef.current].find((el) => el?.checkVisibility?.()) ?? dockRef.current
    toolbar?.querySelector('button')?.focus()
  }, [])

  const dirty =
    !!page &&
    (title !== original.title || content !== original.content || published !== original.published)

  const mediaPicker = useMediaPicker(editorRef)
  const mindmapBlock = useMindmapBlock(editorRef)

  const titleTooLong = title.length > MAX_TITLE_LENGTH

  useUnsavedWarning(dirty, t('pageEdit.unsavedWarning'))

  const pageLoaded = !!page && page.slug === slug
  const { discardDraft, syncState } = useDraftAutosave({
    slug,
    enabled: pageLoaded && draftCheckedFor === slug && !draftOffer,
    dirty,
    title,
    content,
    baseVersionRef,
  })
  const otherEditors = useEditingHeartbeat(slug, pageLoaded)

  const handleCancel = useCallback(async () => {
    if (await confirmDiscard(dirty, t('pageEdit.unsavedWarning'))) {
      discardDraft()
      navigate(`/page/${slug}`, {
        state: { scrollAnchor: readReadingAnchor(), handoff: handOffPage({ ...arrival, page }) },
      })
    }
  }, [dirty, t, navigate, slug, discardDraft, arrival, page])
  useEffect(() => showPage(() => ({ ...arrival, page })))

  const handleRestoreDraft = useCallback(() => {
    if (!draftOffer) return
    setTitle(draftOffer.title)
    setContent(draftOffer.content)
    // Keep the version the draft was written against: if the page changed
    // since, saving hits the normal 409 conflict flow instead of silently
    // overwriting the newer version.
    if (draftOffer.baseVersion != null) baseVersionRef.current = draftOffer.baseVersion
    setEditorEpoch((n) => n + 1)
    setDraftOffer(null)
  }, [draftOffer])

  const handleDiscardDraft = useCallback(() => {
    clearDraft(slug).catch(() => {})
    setDraftOffer(null)
  }, [slug])

  // 畫面上已經是這一頁（檢視頁交過來的）時，版本沒變就不必換。已經開始打字也不換：
  // 存檔照舊帶打字時的版本，伺服器上較新的版本會走 409 衝突流程，不會蓋掉。
  const applyLoaded = useEffectEvent((p) => {
    const shown = page?.slug === p.slug
    setPage(p)
    if (shown && (page.version === p.version || dirty)) return
    setTitle(p.title)
    setContent(p.content_md)
    setPublished(toLocalInput(p.published_at))
    setOriginal({ title: p.title, content: p.content_md, published: toLocalInput(p.published_at) })
    baseVersionRef.current = p.version
    if (shown) setEditorEpoch((n) => n + 1)
  })

  useEffect(() => {
    let current = true
    getPage(slug).then(async (p) => {
      if (!canEdit(p?.effective_permission, user?.role)) {
        // Read-only users shouldn't land in the editor at all; bounce
        // them to the view page instead.
        navigate(`/page/${slug}`)
        return
      }
      applyLoaded(p)
      setDraftOffer(null)
      await migrateLegacyDrafts(user?.id)
      // Without the server copy we can't offer it; editing still works and
      // autosave starts a fresh draft.
      const draft = await loadDraft(slug).catch(() => null)
      if (!current) return
      const differs = draft && (draft.title !== p.title || draft.content !== p.content_md)
      if (draft && !differs) clearDraft(slug).catch(() => {})
      setDraftOffer(differs ? draft : null)
      setDraftCheckedFor(slug)
    }).catch(() => {
      if (current) navigate('/')
    })
    return () => { current = false }
  }, [slug])

  useEffect(() => {
    fetchPageTags(slug)
  }, [slug, fetchPageTags])

  useEffect(() => {
    const id = setTimeout(() => setPublicNoteShown(false), PUBLIC_NOTE_MS)
    return () => clearTimeout(id)
  }, [])

  // 目錄跟著內文更新；Milkdown 建好前由頂替的靜態內文提供
  useEffect(() => {
    if (!editorReady) return
    const seen = new Set()
    const next = [...paperRef.current.querySelectorAll('.ProseMirror :is(h1, h2, h3)[id]')]
      .filter((el) => !seen.has(el.id) && seen.add(el.id))
      .map((el) => ({ id: el.id, level: Number(el.tagName.slice(1)), text: el.textContent.trim() }))
    setHeadings((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [editorReady, content])

  useEffect(() => {
    if (!pageLoaded || returnTo == null) return
    const paper = paperRef.current
    return holdScroll(paper, () => scrollToReadingAnchor(paper, returnTo))
  }, [pageLoaded, returnTo])

  const handleSave = useCallback(async () => {
    if (!title.trim() || title.length > MAX_TITLE_LENGTH || saving) return
    setSaving(true)
    setError('')
    setConflict(null)
    try {
      // Milkdown round-trips pasted <br> tags as raw HTML; normalize to
      // markdown hard breaks before persisting so new content stays clean.
      // Read live markdown from the editor to bypass the 200ms debounce and
      // the addToHistory:false filter that makes ordered-list edits drop silently.
      const liveMarkdown = editorRef.current?.getMarkdown?.()
      const cleanContent = stripBrTags(liveMarkdown != null ? liveMarkdown : content)
      const payload = {
        title,
        content_md: cleanContent,
        base_version: baseVersionRef.current,
        ...(published !== original.published ? { published_at: fromLocalInput(published) } : {}),
      }
      const updated = await updatePage(slug, payload)
      baseVersionRef.current = updated.version
      // Refresh the sidebar in the background instead of making the user wait
      // an extra round trip before seeing the saved page.
      fetchTree().catch(() => {})
      setOriginal({ title, content: cleanContent, published })
      setSaving(false)
      discardDraft()
      // PUT 只回 pages 那一列，作者、權限、審閱、道謝要沿用 GET 拿到的
      const saved = {
        ...page,
        title: updated.title,
        content_md: updated.content_md,
        version: updated.version,
        updated_at: updated.updated_at,
      }
      // 檢視頁靠 saved 提示已儲存，並回到剛才編輯的段落
      navigate(`/page/${slug}`, {
        state: { scrollAnchor: readReadingAnchor(), saved: true, handoff: handOffPage({ ...arrival, page: saved }) },
      })
    } catch (err) {
      console.error('Save failed:', err)
      if (err?.response?.status === 409) {
        const detail = err.response.data?.detail
        // Keep user's edits locally; surface a banner so they can decide.
        setConflict({
          currentVersion: detail?.current_version,
          yourVersion: detail?.your_version,
          message: detail?.message || t('pageEdit.conflict.default'),
        })
        setError('')
      } else {
        const detail = err?.response?.data?.detail
        // FastAPI validation errors (422) carry a list; don't surface Axios's bare status text.
        const msg = Array.isArray(detail)
          ? (detail.some((d) => d?.loc?.includes('title')) ? t('pageEdit.titleTooLong', { max: MAX_TITLE_LENGTH }) : detail[0]?.msg || t('pageEdit.saveFailed'))
          : typeof detail === 'string' ? detail : detail?.message || err.message || t('pageEdit.saveFailed')
        setError(msg)
      }
      setSaving(false)
    }
  }, [slug, title, content, published, original.published, saving, navigate, fetchTree, updatePage, t, discardDraft, arrival, page])

  const handleReloadLatest = useCallback(async () => {
    try {
      const latest = await getPage(slug)
      const discard = await askConfirm({
        title: t('pageEdit.conflict.confirmDiscard'),
        confirmLabel: t('pageEdit.conflict.discardMine'),
        cancelLabel: t('confirm.stay'),
        variant: 'danger',
      })
      if (discard) {
        setTitle(latest.title)
        setContent(latest.content_md)
        setPublished(toLocalInput(latest.published_at))
        setOriginal({ title: latest.title, content: latest.content_md, published: toLocalInput(latest.published_at) })
        baseVersionRef.current = latest.version
        // The editor is uncontrolled (reads defaultValue on mount only), so
        // remount it; otherwise it keeps showing — and handleSave, which reads
        // the live editor, would save — the edits the user just discarded.
        setEditorEpoch((n) => n + 1)
        setConflict(null)
      }
    } catch (e) {
      console.error('Failed to reload:', e)
    }
  }, [getPage, slug, t])

  const handleOverwrite = useCallback(async () => {
    // Fetch latest so we can show the user what they're about to lose —
    // "yes/no" with no preview invites silent data loss when a third
    // writer has landed between the conflict and the retry.
    let latest
    try {
      latest = await getPage(slug)
    } catch (e) {
      console.error('Failed to fetch latest page state:', e)
      setError(t('pageEdit.conflict.fetchLatestFailed'))
      return
    }
    const serverContent = latest.content_md || ''
    const localContent = content || ''
    const summary =
      serverContent === localContent
        ? t('pageEdit.conflict.summarySame')
        : t('pageEdit.conflict.summaryDiff', { server: serverContent.length, local: localContent.length })
    const overwrite = await askConfirm({
      title: t('pageEdit.conflict.overwriteTitle'),
      message: summary,
      confirmLabel: t('pageEdit.conflict.overwriteMine'),
      cancelLabel: t('confirm.stay'),
      variant: 'danger',
    })
    if (!overwrite) return

    baseVersionRef.current = latest.version
    setConflict(null)
    // baseVersionRef is synchronous — no need to defer. If the save still
    // returns 409 (yet another concurrent writer landed between these two
    // lines), handleSave will re-render the conflict banner rather than
    // silently loop here.
    await handleSave()
  }, [getPage, slug, handleSave, content, t])

  useSaveShortcut(handleSave)

  const handleVerifyReview = useCallback(async () => {
    const res = await api.post(`/pages/${slug}/review/verify`)
    setPage((p) => ({ ...p, review: res.data }))
  }, [slug])

  // Gate on the loaded page matching the current slug. React Router keeps
  // PageEdit mounted across slug transitions, so while navigating A→B the
  // still-loaded page is A (page.slug !== slug); showing the loader unmounts
  // the uncontrolled Milkdown editor until B's content arrives, so a save can
  // never write the previous page's body onto the new one. (Editor also keys
  // on slug as a second guard.)
  if (!page || page.slug !== slug) {
    return (
      <div className="page-frame page-frame--rail page-frame--reading" aria-busy="true" aria-label={t('common.loading')}>
        <div>
          <div className="skeleton h-12 w-2/3 mb-6 rounded-xl" />
          <div className="skeleton h-[500px] w-full rounded-2xl" />
        </div>
      </div>
    )
  }

  // 和檢視頁的按鈕同一個位置：儲存在「編輯」那裡，取消佔「收藏、更多」那兩顆的位置
  const renderActions = (variant) => (
    <div
      ref={variant === 'dock' ? dockRef : inlineActionsRef}
      role="toolbar"
      aria-label={t('pageEdit.toolbar')}
      className={`page-actions page-actions-${variant}`}
    >
      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !title.trim() || titleTooLong}
        className={`fab-btn fab-btn-primary${dirty ? ' has-unsaved' : ''}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6L9 17l-5-5" />
        </svg>
        {t('pageEdit.save')}
      </button>
      <button type="button" onClick={handleCancel} className="fab-btn fab-btn-secondary page-actions-cancel">
        {t('pageEdit.cancel')}
      </button>
    </div>
  )

  return (
    <div className="edit-host">
    <ReadingProgress />
    <div className="page-frame page-frame--rail page-frame--reading">
      <article className="edit-main toc-fab-clearance min-w-0 w-full">
        <PageHeader
          page={page}
          slug={slug}
          isGuest={false}
          editing
          title={(
            <EditableTitle
              value={title}
              onChange={setTitle}
              editorRef={editorRef}
              label={t('pageEdit.titleLabel')}
              placeholder={t('pageEdit.titlePlaceholder')}
            />
          )}
          actions={renderActions('inline')}
          review={{ writable: true, onVerify: handleVerifyReview }}
          meta={(
            // 手機上作者、日期那一行放不下狀態文字，換行會讓正文往下跳；改由儲存按鈕上的紅點表示，
            // 文字留給螢幕閱讀器。草稿同步失敗時一定要讓人看到，才照常顯示
            <span className={`edit-status${dirty && syncState === 'failed' ? '' : ' max-sm:sr-only'}`} aria-live="polite">
              <span className={`edit-status-dot${dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
              <span className="edit-status-text">
                <span>{saving ? t('pageEdit.saving') : dirty ? t('pageEdit.status.unsaved') : t('pageEdit.status.clean')}</span>
                {!saving && dirty && SYNC_NOTE[syncState] && (
                  <span className={`edit-status-sync${syncState === 'failed' ? ' is-failed' : ''}`}>
                    {t(SYNC_NOTE[syncState])}
                  </span>
                )}
              </span>
            </span>
          )}
        />
        {page?.blog && <PublishDateField value={published} onChange={setPublished} />}
        <EditorsNotice editors={otherEditors} />
        {draftOffer && (
          <div className="draft-offer" role="status">
            <div className="font-semibold mb-1">{t('pageEdit.draft.title')}</div>
            <div className="mb-2">
              {t('pageEdit.draft.detail', { time: new Date(draftOffer.savedAt).toLocaleString() })}
              {draftOffer.baseVersion != null && draftOffer.baseVersion !== page.version && (
                <> {t('pageEdit.draft.stale', { draftVersion: draftOffer.baseVersion, currentVersion: page.version })}</>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRestoreDraft}
                className="btn-primary"
              >
                {t('pageEdit.draft.restore')}
              </button>
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="btn-quiet"
              >
                {t('pageEdit.draft.discard')}
              </button>
            </div>
          </div>
        )}
        {titleTooLong && <Notice className="mb-3 px-3 py-2">{t('pageEdit.titleTooLong', { max: MAX_TITLE_LENGTH })}</Notice>}
        {error && <Notice className="mb-3 px-3 py-2">{error}</Notice>}
        {conflict && (
          <div className="mb-3 px-3 py-3 bg-amber-500/10 text-amber-900 dark:text-amber-300 text-sm rounded-lg border border-amber-500/35">
            <div className="font-semibold mb-1">{t('pageEdit.conflict.title')}</div>
            <div className="mb-2">
              {t('pageEdit.conflict.detail', {
                message: conflict.message,
                currentVersion: conflict.currentVersion,
                yourVersion: conflict.yourVersion,
              })}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleReloadLatest}
                className="px-3 py-1 bg-white border border-amber-400 text-amber-900 dark:text-amber-300 rounded hover:bg-amber-100"
              >
                {t('pageEdit.conflict.discardMine')}
              </button>
              <button
                type="button"
                onClick={handleOverwrite}
                className="px-3 py-1 bg-amber-600 text-white rounded hover:bg-amber-700"
              >
                {t('pageEdit.conflict.overwriteMine')}
              </button>
            </div>
          </div>
        )}
        <div ref={paperRef} data-reading-body className="editor-paper relative min-h-[500px]">
          {!editorReady && (
            <div className="milkdown" inert>
              <div className="editor">
                <MarkdownViewer content={content} onHeadings={setHeadings} />
              </div>
            </div>
          )}
          <div className={editorReady ? undefined : 'invisible absolute inset-x-0 top-0'}>
            <Editor
              key={editorKey}
              ref={editorRef}
              defaultValue={content}
              onChange={setContent}
              onMediaPickerOpen={mediaPicker.onOpen}
              onMindmapOpen={mindmapBlock.onOpen}
              onMindmapEdit={mindmapBlock.edit}
              onTabOut={handleEditorTabOut}
              onReady={() => setReadyEditor(editorKey)}
              pageSlug={slug}
            />
          </div>
        </div>
      </article>

      {/* 右欄和檢視頁同一套：按鈕在上、目錄在下；狀態以外的說明放在目錄後面，目錄才不會往下移 */}
      <aside className="hidden lg:block no-print">
        <div className="page-right-rail">
          <div className="page-action-dock-wrap">
            {renderActions('dock')}
          </div>
          <TableOfContents headings={headings} />
          <div className="edit-rail-notes">
            {page.is_public && <p className="edit-public-note">{t('pageEdit.publicWarning')}</p>}
            <p>{t('pageEdit.shortcutHint', { shortcut: formatShortcut('Mod-s') })}</p>
          </div>
        </div>
      </aside>

      <TocDrawer
        headings={headings}
        open={tocDrawerOpen}
        onOpen={() => setTocDrawerOpen(true)}
        onClose={() => setTocDrawerOpen(false)}
      />

      {page.is_public && publicNoteShown && (
        <div role="status" className="flex lg:hidden fixed bottom-6 left-4 right-20 z-[110] edit-public-note edit-public-note-floating animate-enter">
          <span>{t('pageEdit.publicWarning')}</span>
          <button
            type="button"
            onClick={() => setPublicNoteShown(false)}
            className="edit-public-note-dismiss"
            aria-label={t('pageEdit.dismissPublicWarning')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}
    </div>

      <EditorModals mediaPicker={mediaPicker} mindmap={mindmapBlock} />
    </div>
  )
}
