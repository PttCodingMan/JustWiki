import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { sanitizeDiagramSvg } from '../lib/diagramSvg'
import usePages from '../store/usePages'
import useAuth from '../store/useAuth'
import { canEdit } from '../store/usePermissions'
import Editor from '../components/Editor/Editor'
import MediaPickerModal from '../components/Editor/MediaPickerModal'
import MarkdownViewer from '../components/Viewer/MarkdownViewer'
import MindmapView from '../components/MindmapView'
import MindmapLayoutSelect from '../components/MindmapLayoutSelect'
import DrawioModal from '../components/DrawioModal'
import useUnsavedWarning, { confirmDiscard } from '../hooks/useUnsavedWarning'
import { useMediaPicker, useSaveShortcut } from '../hooks/useEditorPage'
import useDraftAutosave from '../hooks/useDraftAutosave'
import { clearDraft, loadDraft, pruneDrafts } from '../lib/drafts'
import { stripBrTags } from '../lib/markdown'
import api from '../api/client'

// Mindmap pages always show the live preview, so emit editor changes sooner
// than the editor's 200ms default. The editor backs off automatically when
// serializing a large doc gets expensive (see Editor/changeEmitter.js).
const MINDMAP_CHANGE_DELAY = 60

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
  const [mindmapLayout, setMindmapLayout] = useState('lr')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(null)  // { currentVersion } on 409
  const [original, setOriginal] = useState({ title: '', content: '', mindmapLayout: 'lr' })
  // Local draft found on load that differs from the server copy; the user
  // chooses to restore or discard it. Autosave pauses until they do.
  const [draftOffer, setDraftOffer] = useState(null)
  // Bumped to remount the (uncontrolled) editor with restored content.
  const [editorEpoch, setEditorEpoch] = useState(0)
  const baseVersionRef = useRef(null)
  const editorRef = useRef(null)
  const saveBtnRef = useRef(null)
  const handleEditorTabOut = useCallback(() => {
    saveBtnRef.current?.focus()
  }, [])

  const dirty =
    !!page &&
    (title !== original.title ||
      content !== original.content ||
      mindmapLayout !== original.mindmapLayout)

  // Preview state. Document pages default to off; mindmap pages default to
  // on (set inside the page load effect below, so the initial render of a
  // doc never triggers a split layout).
  const [showPreview, setShowPreview] = useState(false)

  // Draw.io state
  const [drawioOpen, setDrawioOpen] = useState(false)
  const [editingDiagram, setEditingDiagram] = useState(null) // { id, xml } or null for new
  const [diagrams, setDiagrams] = useState({}) // id -> diagram data

  const mediaPicker = useMediaPicker(editorRef)

  useUnsavedWarning(dirty, t('pageEdit.unsavedWarning'))

  const discardDraft = useDraftAutosave({
    userId: user?.id,
    slug,
    enabled: !!page && page.slug === slug && !draftOffer,
    dirty,
    title,
    content,
    mindmapLayout,
    baseVersionRef,
  })

  const handleCancel = useCallback(() => {
    if (confirmDiscard(dirty, t('pageEdit.unsavedWarning'))) {
      discardDraft()
      navigate(`/page/${slug}`)
    }
  }, [dirty, t, navigate, slug, discardDraft])

  const handleRestoreDraft = useCallback(() => {
    if (!draftOffer) return
    setTitle(draftOffer.title)
    setContent(draftOffer.content)
    setMindmapLayout(draftOffer.mindmapLayout || 'lr')
    // Keep the version the draft was written against: if the page changed
    // since, saving hits the normal 409 conflict flow instead of silently
    // overwriting the newer version.
    if (draftOffer.baseVersion != null) baseVersionRef.current = draftOffer.baseVersion
    setEditorEpoch((n) => n + 1)
    setDraftOffer(null)
  }, [draftOffer])

  const handleDiscardDraft = useCallback(() => {
    clearDraft(user?.id, slug)
    setDraftOffer(null)
  }, [user?.id, slug])

  useEffect(() => {
    getPage(slug).then((p) => {
      if (!canEdit(p?.effective_permission, user?.role)) {
        // Read-only users shouldn't land in the editor at all; bounce
        // them to the view page instead.
        navigate(`/page/${slug}`)
        return
      }
      setPage(p)
      setTitle(p.title)
      setContent(p.content_md)
      const initialLayout = p.mindmap_layout || 'lr'
      setMindmapLayout(initialLayout)
      setOriginal({ title: p.title, content: p.content_md, mindmapLayout: initialLayout })
      baseVersionRef.current = p.version
      pruneDrafts()
      const draft = loadDraft(user?.id, slug)
      const differs = draft && (
        draft.title !== p.title ||
        draft.content !== p.content_md ||
        (draft.mindmapLayout || 'lr') !== initialLayout
      )
      if (draft && !differs) clearDraft(user?.id, slug)
      setDraftOffer(differs ? draft : null)
      // React Router keeps PageEdit mounted across slug transitions, so
      // ALWAYS reset preview to the per-page default — not just the mindmap
      // branch — otherwise opening a mindmap and then a doc leaves the doc
      // stuck in split view.
      setShowPreview(p.page_type === 'mindmap')
    }).catch(() => {
      navigate('/')
    })
  }, [slug])

  // Extract unique diagram IDs from content; a diagram may be referenced
  // more than once, but the editor preview should render each unique diagram
  // a single time (and React needs unique keys).
  const diagramIds = useMemo(() => {
    const seen = new Set()
    const re = /::drawio\\?\[(\d+)\\?\]/g
    let m
    while ((m = re.exec(content)) !== null) {
      seen.add(parseInt(m[1]))
    }
    return [...seen]
  }, [content])

  useEffect(() => {
    const controller = new AbortController()
    for (const id of diagramIds) {
      if (!diagrams[id]) {
        api.get(`/diagrams/${id}`, { signal: controller.signal }).then(res => {
          setDiagrams(prev => ({ ...prev, [id]: res.data }))
        }).catch(() => {})
      }
    }
    return () => controller.abort()
  }, [diagramIds])

  // Draw.io handlers
  const handleDrawioOpen = useCallback(() => {
    setEditingDiagram(null)
    setDrawioOpen(true)
  }, [])

  const handleDiagramEdit = useCallback((diagramId) => {
    const diagram = diagrams[diagramId]
    if (diagram) {
      setEditingDiagram({ id: diagramId, xml: diagram.xml_data })
      setDrawioOpen(true)
    }
  }, [diagrams])

  const handleDrawioSave = useCallback(async ({ xml, svg }) => {
    try {
      if (editingDiagram) {
        // Update existing diagram
        await api.put(`/diagrams/${editingDiagram.id}`, {
          xml_data: xml,
          svg_cache: svg,
        })
        setDiagrams(prev => ({
          ...prev,
          [editingDiagram.id]: { ...prev[editingDiagram.id], xml_data: xml, svg_cache: svg }
        }))
      } else {
        // Create new diagram
        const res = await api.post('/diagrams', {
          name: `Diagram ${Date.now()}`,
          xml_data: xml,
          page_id: page?.id,
        })
        const newId = res.data.id
        // Save SVG cache
        await api.put(`/diagrams/${newId}`, { svg_cache: svg })
        // Insert directive into editor at cursor position
        const directive = `\n::drawio[${newId}]\n`
        if (editorRef.current) {
          editorRef.current.insertText(directive)
        }
        setDiagrams(prev => ({ ...prev, [newId]: { ...res.data, svg_cache: svg } }))
      }
    } catch (err) {
      console.error('Failed to save diagram:', err)
    }
    setDrawioOpen(false)
    setEditingDiagram(null)
  }, [editingDiagram, page])

  const handleDrawioClose = useCallback(() => {
    setDrawioOpen(false)
    setEditingDiagram(null)
  }, [])

  const handleSave = useCallback(async () => {
    if (!title.trim() || saving) return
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
      // Only include layout for mindmap pages — sending it for documents
      // would be a no-op storage write and clutters activity logs.
      if (page?.page_type === 'mindmap') {
        payload.mindmap_layout = mindmapLayout
      }
      const updated = await updatePage(slug, payload)
      baseVersionRef.current = updated.version
      // Refresh the sidebar in the background instead of making the user wait
      // an extra round trip before seeing the saved page.
      fetchTree().catch(() => {})
      setOriginal({ title, content: cleanContent, mindmapLayout })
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
        const msg = typeof detail === 'string' ? detail : detail?.message || err.message || t('pageEdit.saveFailed')
        setError(msg)
      }
      setSaving(false)
    }
  }, [slug, title, content, mindmapLayout, page, saving, navigate, fetchTree, updatePage, t, discardDraft])

  const handleReloadLatest = useCallback(async () => {
    try {
      const latest = await getPage(slug)
      if (confirm(t('pageEdit.conflict.confirmDiscard'))) {
        const latestLayout = latest.mindmap_layout || 'lr'
        setTitle(latest.title)
        setContent(latest.content_md)
        setMindmapLayout(latestLayout)
        setOriginal({
          title: latest.title,
          content: latest.content_md,
          mindmapLayout: latestLayout,
        })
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
    if (!confirm(t('pageEdit.conflict.confirmOverwrite', { summary }))) return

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
      <div className="max-w-[56rem]" aria-busy="true" aria-label={t('common.loading')}>
        <div className="skeleton h-12 w-2/3 mb-6 rounded-xl" />
        <div className="skeleton h-[500px] w-full rounded-2xl" />
      </div>
    )
  }

  return (
    <div className={showPreview ? 'edit-split-root' : 'max-w-[56rem]'}>
      <div role="toolbar" aria-label={t('pageEdit.toolbar')} className="edit-toolbar">
        <p className="edit-status" aria-live="polite">
          <span className={`edit-status-dot${dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
          {saving ? t('pageEdit.saving') : dirty ? t('pageEdit.status.unsaved') : t('pageEdit.status.clean')}
        </p>
        <span className="max-md:hidden text-xs text-text-secondary">{t('pageEdit.shortcutHint')}</span>
        <div className="ml-auto flex items-center gap-2">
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
            ref={saveBtnRef}
            type="button"
            onClick={handleSave}
            disabled={saving || !title.trim()}
            className="btn-primary"
          >
            {t('pageEdit.save')}
          </button>
        </div>
      </div>
      <div className="mb-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              editorRef.current?.focus()
            }
          }}
          aria-label={t('pageEdit.titleLabel')}
          className="title-field font-display text-[2.4rem] sm:text-[3.2rem] leading-[1.05] tracking-[-0.025em] text-text w-full placeholder:text-text-tertiary/70"
          placeholder={t('pageEdit.titlePlaceholder')}
        />
      </div>
      {page?.is_public && (
        <div className="mb-3 px-3 py-2 bg-yellow-500/10 dark:bg-yellow-900/30 border border-yellow-500/35 dark:border-yellow-700 text-yellow-800 dark:text-yellow-200 rounded-lg text-sm flex items-center gap-2">
          <span role="img" aria-hidden="true">⚠</span>
          <span>{t('pageEdit.publicWarning')}</span>
        </div>
      )}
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
      {error && (
        <div className="mb-3 px-3 py-2 bg-red-500/10 text-red-600 text-sm rounded-lg border border-red-500/25">
          {error}
        </div>
      )}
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
              changeDelay={page?.page_type === 'mindmap' ? MINDMAP_CHANGE_DELAY : undefined}
              onDrawioOpen={handleDrawioOpen}
              onMediaPickerOpen={mediaPicker.onOpen}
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
                    onClick={() => handleDiagramEdit(id)}
                  >
                    {diagrams[id]?.svg_cache ? (
                      <div
                        className="diagram-edit-preview-svg"
                        dangerouslySetInnerHTML={{ __html: sanitizeDiagramSvg(diagrams[id].svg_cache) }}
                      />
                    ) : (
                      <div className="diagram-edit-preview-placeholder">
                        {t('pageEdit.diagramLoading', { id })}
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
                <span className="eyebrow">
                  {page?.page_type === 'mindmap' ? t('pageEdit.mindmapPreview') : t('pageEdit.preview')}
                </span>
                {page?.page_type === 'mindmap' && (
                  <MindmapLayoutSelect value={mindmapLayout} onChange={setMindmapLayout} />
                )}
              </div>
              {page?.page_type === 'mindmap' ? (
                <MindmapView content={content} title={title} layout={mindmapLayout} />
              ) : (
                <MarkdownViewer content={content} />
              )}
            </div>
          </div>
        )}
      </div>

      <DrawioModal
        open={drawioOpen}
        xml={editingDiagram?.xml || ''}
        onSave={handleDrawioSave}
        onClose={handleDrawioClose}
      />

      <MediaPickerModal
        open={mediaPicker.open}
        onClose={mediaPicker.onClose}
        onInsert={mediaPicker.onInsert}
      />
    </div>
  )
}
