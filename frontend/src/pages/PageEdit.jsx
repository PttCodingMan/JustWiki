import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { sanitizeDiagramSvg } from '../lib/diagramSvg'
import usePages from '../store/usePages'
import useAuth from '../store/useAuth'
import { canEdit } from '../store/usePermissions'
import Editor from '../components/Editor/Editor'
import { EditorModals, TitleInput } from '../components/Editor/EditorChrome'
import MarkdownViewer from '../components/Viewer/MarkdownViewer'
import { Notice } from '../components/ui'
import useUnsavedWarning, { confirmDiscard } from '../hooks/useUnsavedWarning'
import { useDrawio, useMediaPicker, useMindmapBlock, useSaveShortcut } from '../hooks/useEditorPage'
import useDraftAutosave from '../hooks/useDraftAutosave'
import { askConfirm } from '../lib/askConfirm'
import { useEditingHeartbeat } from '../hooks/usePresence'
import { EditorsNotice } from '../components/EditingPresence'
import { clearDraft, loadDraft } from '../lib/drafts'
import { migrateLegacyDrafts } from '../lib/legacyDrafts'
import { stripBrTags } from '../lib/markdown'

// Mirrors MAX_TITLE_LENGTH in backend/app/schemas.py.
const MAX_TITLE_LENGTH = 500

// Whether unsaved edits are at least safe as a server draft.
const SYNC_NOTE = {
  saved: 'pageEdit.status.draftSaved',
  failed: 'pageEdit.status.unsynced',
}

export default function PageEdit() {
  const { t } = useTranslation()
  const { slug } = useParams()
  const navigate = useNavigate()
  const getPage = usePages((s) => s.getPage)
  const updatePage = usePages((s) => s.updatePage)
  const fetchTree = usePages((s) => s.fetchTree)
  const { user } = useAuth()
  const [page, setPage] = useState(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(null)  // { currentVersion } on 409
  const [original, setOriginal] = useState({ title: '', content: '' })
  // Local draft found on load that differs from the server copy; the user
  // chooses to restore or discard it. Autosave pauses until they do.
  const [draftOffer, setDraftOffer] = useState(null)
  // Slug whose server draft has been checked. Autosave waits for it, or the
  // first keystrokes could overwrite a draft that hasn't been offered yet.
  const [draftCheckedFor, setDraftCheckedFor] = useState(null)
  // Bumped to remount the (uncontrolled) editor with restored content.
  const [editorEpoch, setEditorEpoch] = useState(0)
  const baseVersionRef = useRef(null)
  const editorRef = useRef(null)
  const toolbarRef = useRef(null)
  const handleEditorTabOut = useCallback(() => {
    toolbarRef.current?.querySelector('button')?.focus()
  }, [])

  const dirty =
    !!page &&
    (title !== original.title || content !== original.content)

  const [showPreview, setShowPreview] = useState(false)

  const mediaPicker = useMediaPicker(editorRef)
  const drawio = useDrawio(editorRef, { pageId: page?.id, content })
  const { diagrams, diagramIds } = drawio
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
      navigate(`/page/${slug}`)
    }
  }, [dirty, t, navigate, slug, discardDraft])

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

  useEffect(() => {
    let current = true
    getPage(slug).then(async (p) => {
      if (!canEdit(p?.effective_permission, user?.role)) {
        // Read-only users shouldn't land in the editor at all; bounce
        // them to the view page instead.
        navigate(`/page/${slug}`)
        return
      }
      setPage(p)
      setTitle(p.title)
      setContent(p.content_md)
      setOriginal({ title: p.title, content: p.content_md })
      baseVersionRef.current = p.version
      setDraftOffer(null)
      // React Router keeps PageEdit mounted across slug transitions; start
      // every page with the preview closed.
      setShowPreview(false)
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
      }
      const updated = await updatePage(slug, payload)
      baseVersionRef.current = updated.version
      // Refresh the sidebar in the background instead of making the user wait
      // an extra round trip before seeing the saved page.
      fetchTree().catch(() => {})
      setOriginal({ title, content: cleanContent })
      setSaving(false)
      discardDraft()
      navigate(`/page/${slug}`)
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
  }, [slug, title, content, saving, navigate, fetchTree, updatePage, t, discardDraft])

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
        setOriginal({ title: latest.title, content: latest.content_md })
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

  // Gate on the loaded page matching the current slug. React Router keeps
  // PageEdit mounted across slug transitions, so while navigating A→B the
  // still-loaded page is A (page.slug !== slug); showing the loader unmounts
  // the uncontrolled Milkdown editor until B's content arrives, so a save can
  // never write the previous page's body onto the new one. (Editor also keys
  // on slug as a second guard.)
  if (!page || page.slug !== slug) {
    return (
      <div className="page-frame page-frame--rail" aria-busy="true" aria-label={t('common.loading')}>
        <div>
          <div className="skeleton h-12 w-2/3 mb-6 rounded-xl" />
          <div className="skeleton h-[500px] w-full rounded-2xl" />
        </div>
      </div>
    )
  }

  return (
    <div className="edit-host">
      <div className={`edit-frame ${showPreview ? 'edit-split-root' : 'page-frame page-frame--rail'}`}>
        <div className="edit-main">
          <div className="mb-2">
            <TitleInput
              editorRef={editorRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label={t('pageEdit.titleLabel')}
              className="w-full"
              placeholder={t('pageEdit.titlePlaceholder')}
            />
          </div>
          {page?.is_public && (
            <div className="mb-3 px-3 py-2 bg-yellow-500/10 dark:bg-yellow-900/30 border border-yellow-500/35 dark:border-yellow-700 text-yellow-800 dark:text-yellow-200 rounded-lg text-sm flex items-center gap-2">
              <span role="img" aria-hidden="true">⚠</span>
              <span>{t('pageEdit.publicWarning')}</span>
            </div>
          )}
          <EditorsNotice editors={otherEditors} />
          {draftOffer && (
            <div className="mb-3 px-3 py-3 bg-sky-500/10 text-sky-900 dark:text-sky-200 text-sm rounded-lg border border-sky-500/30">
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
                  className="px-3 py-1 bg-sky-600 text-white rounded hover:bg-sky-700"
                >
                  {t('pageEdit.draft.restore')}
                </button>
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="px-3 py-1 bg-surface border border-sky-500/40 rounded hover:bg-surface-hover"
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
          <div className={`mt-5 ${showPreview ? 'edit-split-panels' : ''}`}>
            {/* Editor panel */}
            <div className={showPreview ? 'edit-split-editor' : ''}>
              <div className="editor-paper bg-surface rounded-2xl shadow-sm border border-hairline min-h-[500px]">
                <Editor
                  key={`${slug}:${editorEpoch}`}
                  ref={editorRef}
                  defaultValue={content}
                  onChange={setContent}
                  onDrawioOpen={drawio.onOpen}
                  onMediaPickerOpen={mediaPicker.onOpen}
                  onMindmapOpen={mindmapBlock.onOpen}
                  onMindmapEdit={mindmapBlock.edit}
                  onTabOut={handleEditorTabOut}
                  pageSlug={slug}
                />
              </div>

              {/* Diagram previews */}
              {diagramIds.length > 0 && (
                <div className="mt-4">
                  <div className="text-sm font-medium text-text-secondary mb-2">
                    {t('pageEdit.diagramsLabel')}
                  </div>
                  <div className="space-y-3">
                    {diagramIds.map(id => (
                      <div
                        key={id}
                        className="diagram-edit-preview"
                        onClick={() => drawio.edit(id)}
                      >
                        {diagrams[id]?.svg_cache ? (
                          <div
                            className="diagram-edit-preview-svg"
                            dangerouslySetInnerHTML={{ __html: sanitizeDiagramSvg(diagrams[id].svg_cache) }}
                          />
                        ) : (
                          <div className="diagram-edit-preview-placeholder">
                            {diagrams[id] ? t('pageEdit.diagramNoPreview', { id }) : t('pageEdit.diagramLoading', { id })}
                          </div>
                        )}
                        <div className="diagram-edit-preview-overlay">
                          <span>{t('pageEdit.diagramOverlay')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Live preview panel */}
            {showPreview && (
              <div className="edit-split-preview">
                <div className="bg-surface rounded-2xl shadow-sm border border-hairline min-h-[500px] p-6 sm:p-8 overflow-auto">
                  <div className="flex items-center justify-between mb-4 pb-2 border-b border-border">
                    <span className="eyebrow">{t('pageEdit.preview')}</span>
                  </div>
                  <MarkdownViewer content={content} />
                </div>
              </div>
            )}
          </div>
        </div>
        <aside className="edit-rail">
          <div ref={toolbarRef} role="toolbar" aria-label={t('pageEdit.toolbar')} className="edit-toolbar">
            <p className="edit-status" aria-live="polite">
              <span className={`edit-status-dot${dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
              <span className="edit-status-text">
                <span>{saving ? t('pageEdit.saving') : dirty ? t('pageEdit.status.unsaved') : t('pageEdit.status.clean')}</span>
                {!saving && dirty && SYNC_NOTE[syncState] && (
                  <span className={`edit-status-sync${syncState === 'failed' ? ' is-failed' : ''}`}>
                    {t(SYNC_NOTE[syncState])}
                  </span>
                )}
              </span>
            </p>
            <span className="edit-hint max-lg:hidden text-xs text-text-secondary">{t('pageEdit.shortcutHint')}</span>
            <div className="edit-actions ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPreview(v => !v)}
                aria-pressed={showPreview}
                aria-label={showPreview ? t('pageEdit.hidePreview') : t('pageEdit.showPreview')}
                title={showPreview ? t('pageEdit.hidePreview') : t('pageEdit.showPreview')}
                className="btn-quiet !px-0 w-9"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="1" y="2" width="6" height="12" rx="1" stroke="currentColor" strokeWidth="1.5" fill="none"/>
                  <rect x="9" y="2" width="6" height="12" rx="1" stroke="currentColor" strokeWidth="1.5" fill={showPreview ? 'currentColor' : 'none'} fillOpacity="0.15"/>
                </svg>
              </button>
              <button type="button" onClick={handleCancel} className="btn-quiet">
                {t('pageEdit.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !title.trim() || titleTooLong}
                className="btn-primary"
              >
                {t('pageEdit.save')}
              </button>
            </div>
          </div>
        </aside>
      </div>

      <EditorModals drawio={drawio} mediaPicker={mediaPicker} mindmap={mindmapBlock} />
    </div>
  )
}
