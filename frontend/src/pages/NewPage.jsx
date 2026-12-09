import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../store/usePages'
import useAuth from '../store/useAuth'
import api from '../api/client'
import Editor from '../components/Editor/Editor'
import { EditorModals, TitleInput } from '../components/Editor/EditorChrome'
import { Notice } from '../components/ui'
import useUnsavedWarning, { confirmDiscard } from '../hooks/useUnsavedWarning'
import { useDrawio, useMediaPicker, useMindmapBlock, useSaveShortcut } from '../hooks/useEditorPage'
import { stripBrTags } from '../lib/markdown'

function findNodeById(nodes, id) {
  for (const node of nodes) {
    if (node.id === id) return node
    if (node.children?.length) {
      const found = findNodeById(node.children, id)
      if (found) return found
    }
  }
  return null
}

export default function NewPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const createPage = usePages((s) => s.createPage)
  const fetchTree = usePages((s) => s.fetchTree)
  const tree = usePages((s) => s.tree)
  const { user } = useAuth()

  useEffect(() => {
    if (user?.role === 'viewer') {
      navigate('/', { replace: true })
    }
  }, [user, navigate])
  const parentParam = searchParams.get('parent')
  const parentIdRaw = parentParam ? Number(parentParam) : null
  const parentId = Number.isInteger(parentIdRaw) && parentIdRaw > 0 ? parentIdRaw : null
  const parentNode = useMemo(
    () => (parentId ? findNodeById(tree, parentId) : null),
    [parentId, tree]
  )
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [templates, setTemplates] = useState([])
  const [selectedTemplate, setSelectedTemplate] = useState(null)
  const [showTemplates, setShowTemplates] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [editorKey, setEditorKey] = useState(0)
  const editorRef = useRef(null)
  const toolbarRef = useRef(null)
  const handleEditorTabOut = useCallback(() => {
    toolbarRef.current?.querySelector('button')?.focus()
  }, [])
  const dirty = !saved && !showTemplates && (title.trim() !== '' || content.trim() !== '')

  const mediaPicker = useMediaPicker(editorRef)
  const drawio = useDrawio(editorRef)
  const mindmapBlock = useMindmapBlock(editorRef)

  useUnsavedWarning(dirty, t('pageEdit.unsavedWarning'))

  const handleCancel = useCallback(async () => {
    if (await confirmDiscard(dirty, t('pageEdit.unsavedWarning'))) {
      navigate('/')
    }
  }, [dirty, t, navigate])

  useEffect(() => {
    api.get('/templates').then((res) => setTemplates(res.data))
  }, [])

  const [parentLookupDone, setParentLookupDone] = useState(false)
  useEffect(() => {
    if (!parentId || parentNode || parentLookupDone) return
    fetchTree()
      .catch(() => {})
      .finally(() => setParentLookupDone(true))
  }, [parentId, parentNode, parentLookupDone, fetchTree])
  const parentMissing = parentId && parentLookupDone && !parentNode

  const selectTemplate = (tmpl) => {
    setSelectedTemplate(tmpl)
    setContent(tmpl.content_md)
    setEditorKey((k) => k + 1)
    setShowTemplates(false)
  }

  const skipTemplates = () => {
    setSelectedTemplate(null)
    setContent('')
    setEditorKey((k) => k + 1)
    setShowTemplates(false)
  }

  const handleSave = useCallback(async () => {
    if (!title.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      const liveMarkdown = editorRef.current?.getMarkdown?.()
      const page = await createPage({
        title,
        content_md: stripBrTags(liveMarkdown != null ? liveMarkdown : content),
        template_id: selectedTemplate?.id,
        parent_id: parentMissing ? null : parentId,
      })
      // Refresh the sidebar in the background; the new row shows up (and its
      // ancestors expand) as soon as the tree arrives.
      fetchTree().catch(() => {})
      setSaved(true)
      navigate(`/page/${page.slug}`)
    } catch (err) {
      console.error('Create failed:', err)
      // A 422 carries `detail` as a list of objects; rendering that as a
      // React child would throw and unmount the page with the unsaved text.
      const detail = err?.response?.data?.detail
      setError(typeof detail === 'string' ? detail : err.message || t('newPage.createFailed'))
      setSaving(false)
    }
  }, [title, content, saving, selectedTemplate, parentId, parentMissing, createPage, fetchTree, navigate, t])

  useSaveShortcut(handleSave)

  const parentHint = parentId ? (
    parentMissing ? (
      <div className="flex items-center gap-2 text-xs mb-3 px-3 py-2 rounded-lg bg-yellow-500/10 border border-yellow-500/25 text-yellow-800 dark:text-yellow-300">
        <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M4.93 19h14.14a2 2 0 001.74-3l-7.07-12a2 2 0 00-3.48 0l-7.07 12a2 2 0 001.74 3z" />
        </svg>
        <span>{t('newPage.parent.missing', { id: parentId })}</span>
        <button
          type="button"
          onClick={() => navigate('/new', { replace: true })}
          className="ml-auto text-yellow-800 dark:text-yellow-300 hover:text-yellow-900 underline"
        >
          {t('newPage.parent.dismiss')}
        </button>
      </div>
    ) : (
      <div className="flex items-center gap-2 text-xs text-text-secondary mb-3 px-3 py-2 rounded-lg bg-surface border border-border">
        <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h12M4 12h8m-8 6h4M20 10v10m-5-5h10" />
        </svg>
        <span>
          {t('newPage.parent.subPageOf')}{' '}
          <span className="font-medium text-text">
            {parentNode ? parentNode.title : t('newPage.parent.loading')}
          </span>
        </span>
        <button
          type="button"
          onClick={() => navigate('/new', { replace: true })}
          className="ml-auto text-primary hover:text-primary-hover underline"
        >
          {t('newPage.parent.remove')}
        </button>
      </div>
    )
  ) : null

  if (showTemplates) {
    return (
      <div className="page-frame animate-enter">
        <h1 className="font-display text-[2.6rem] sm:text-[3.6rem] leading-[1.02] tracking-[-0.025em] text-text mb-8">{t('newPage.title')}</h1>
        {parentHint}

        <p className="text-text-secondary mb-6">{t('newPage.intro')}</p>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3 mb-4">
          <button
            onClick={skipTemplates}
            className="group relative p-5 rounded-2xl border-[1.5px] border-dashed border-border hover:border-primary hover:bg-surface text-left transition-all duration-300 hover:-translate-y-0.5"
          >
            <span className="mb-4 w-10 h-10 rounded-xl flex items-center justify-center bg-primary text-primary-text shadow-sm transition-transform duration-300 group-hover:rotate-90" style={{ transitionTimingFunction: 'var(--ease-spring)' }}>
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
            </span>
            <div className="font-semibold text-text">{t('newPage.starter.blank')}</div>
            <div className="text-sm text-text-secondary mt-1">{t('newPage.starter.blankSub')}</div>
          </button>
          {templates.map((tmpl) => (
            <button
              key={tmpl.id}
              onClick={() => selectTemplate(tmpl)}
              className="group p-5 bg-surface rounded-2xl border border-hairline shadow-xs hover:shadow-lg hover:border-primary/40 text-left transition-all duration-300 hover:-translate-y-0.5"
            >
              <span className="mb-4 w-10 h-10 rounded-xl flex items-center justify-center bg-primary-soft text-sidebar-active-text ring-1 ring-inset ring-primary/15">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" />
                </svg>
              </span>
              <div className="font-semibold text-text">{tmpl.name}</div>
              <div className="text-sm text-text-secondary mt-1">{tmpl.description}</div>
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="edit-host animate-enter">
      <div className="edit-frame page-frame page-frame--rail">
        <div className="edit-main">
          {parentHint}
          <div className="mb-2">
            <TitleInput
              editorRef={editorRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full"
              placeholder={t('newPage.titlePlaceholder')}
              autoFocus
            />
          </div>
          {error && <Notice className="mb-3 px-3 py-2">{error}</Notice>}
          <div className="mt-5 editor-paper bg-surface rounded-2xl shadow-sm border border-hairline min-h-[500px]">
            <Editor
              key={editorKey}
              ref={editorRef}
              defaultValue={content}
              onChange={setContent}
              onDrawioOpen={drawio.onOpen}
              onMediaPickerOpen={mediaPicker.onOpen}
              onMindmapOpen={mindmapBlock.onOpen}
              onMindmapEdit={mindmapBlock.edit}
              onTabOut={handleEditorTabOut}
            />
          </div>
        </div>
        <aside className="edit-rail">
          <div ref={toolbarRef} className="edit-toolbar">
            <p className="edit-status">
              <span>{selectedTemplate ? t('newPage.templateLabel', { name: selectedTemplate.name }) : t('newPage.blankPage')}</span>
              <button onClick={() => setShowTemplates(true)} className="text-primary hover:text-primary-hover underline">
                {selectedTemplate ? t('newPage.change') : t('newPage.useTemplate')}
              </button>
            </p>
            <div className="edit-actions ml-auto flex items-center gap-2">
              <button
                onClick={handleCancel}
                className="btn-quiet"
              >
                {t('newPage.cancel')}
              </button>
              <button
                onClick={handleSave}
                disabled={saving || !title.trim()}
                className="btn-primary"
              >
                {saving ? t('newPage.creating') : t('newPage.create')}
              </button>
            </div>
          </div>
        </aside>
      </div>

      <EditorModals drawio={drawio} mediaPicker={mediaPicker} mindmap={mindmapBlock} />
    </div>
  )
}
