import { useCallback, useEffect, useMemo, useState } from 'react'
import api from '../api/client'
import { MINDMAP_TEMPLATE } from '../lib/mindmap'
import { DEFAULT_MINDMAP_LAYOUT } from '../lib/mindmapBlock'

// Ctrl/Cmd+S calls `onSave` while the page is mounted.
export function useSaveShortcut(onSave) {
  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        onSave()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onSave])
}

// Open state for MediaPickerModal; the picked snippet goes into the editor.
export function useMediaPicker(editorRef) {
  const [open, setOpen] = useState(false)
  const onOpen = useCallback(() => setOpen(true), [])
  const onClose = useCallback(() => setOpen(false), [])
  const onInsert = useCallback((snippet) => {
    editorRef.current?.insertText(`\n${snippet}\n`)
  }, [editorRef])
  return { open, onOpen, onClose, onInsert }
}

// Open state for MindmapBlockModal. `id` is null for a new block, else the
// editor's id for the ```mindmap block being edited (see Editor.updateMindmap).
export function useMindmapBlock(editorRef) {
  const [editing, setEditing] = useState(null) // { id, content, layout } or null
  const onOpen = useCallback(() => {
    setEditing({ id: null, content: MINDMAP_TEMPLATE, layout: DEFAULT_MINDMAP_LAYOUT })
  }, [])
  const edit = useCallback((id, block) => setEditing({ id, ...block }), [])
  // 關掉視窗後回到編輯器，剛點過的心智圖仍是選取狀態，可以直接用鍵盤刪除或繼續打字
  const onClose = useCallback(() => {
    setEditing(null)
    editorRef.current?.focus()
  }, [editorRef])
  const onSave = useCallback((block) => {
    if (editing?.id == null) editorRef.current?.insertMindmap(block)
    else editorRef.current?.updateMindmap(editing.id, block)
    setEditing(null)
    editorRef.current?.focus()
  }, [editing, editorRef])
  return { open: editing !== null, isNew: editing?.id == null, initial: editing, onOpen, edit, onClose, onSave }
}

// Diagrams referenced by `::drawio[id]` in `content`, each listed once (a
// diagram may be referenced more than once, and React needs unique keys).
function diagramIdsIn(content) {
  const ids = new Set()
  for (const m of (content || '').matchAll(/::drawio\\?\[(\d+)\\?\]/g)) ids.add(parseInt(m[1]))
  return [...ids]
}

/**
 * Draw.io editing for an editor page: opening the modal for a new diagram
 * (inserted at the cursor on save) or an existing one, and a cache of the
 * diagrams `content` references for the edit-preview strip.
 */
export function useDrawio(editorRef, { pageId, content } = {}) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null) // { id, xml } or null for new
  const [diagrams, setDiagrams] = useState({}) // id -> diagram data
  const diagramIds = useMemo(() => (content == null ? [] : diagramIdsIn(content)), [content])

  useEffect(() => {
    const controller = new AbortController()
    for (const id of diagramIds) {
      if (!diagrams[id]) {
        api.get(`/diagrams/${id}`, { signal: controller.signal })
          .then((res) => setDiagrams((prev) => ({ ...prev, [id]: res.data })))
          .catch(() => {})
      }
    }
    return () => controller.abort()
  }, [diagramIds]) // eslint-disable-line react-hooks/exhaustive-deps

  const onOpen = useCallback(() => {
    setEditing(null)
    setOpen(true)
  }, [])

  const edit = useCallback((id) => {
    const diagram = diagrams[id]
    if (!diagram) return
    setEditing({ id, xml: diagram.xml_data })
    setOpen(true)
  }, [diagrams])

  const onClose = useCallback(() => {
    setOpen(false)
    setEditing(null)
  }, [])

  const onSave = useCallback(async ({ xml, svg }) => {
    try {
      if (editing) {
        await api.put(`/diagrams/${editing.id}`, { xml_data: xml, svg_cache: svg })
        setDiagrams((prev) => ({ ...prev, [editing.id]: { ...prev[editing.id], xml_data: xml, svg_cache: svg } }))
      } else {
        const res = await api.post('/diagrams', { name: `Diagram ${Date.now()}`, xml_data: xml, page_id: pageId })
        const newId = res.data.id
        await api.put(`/diagrams/${newId}`, { svg_cache: svg })
        editorRef.current?.insertText(`\n::drawio[${newId}]\n`)
        setDiagrams((prev) => ({ ...prev, [newId]: { ...res.data, svg_cache: svg } }))
      }
    } catch (err) {
      console.error('Failed to save diagram:', err)
    }
    onClose()
  }, [editing, pageId, editorRef, onClose])

  return { open, xml: editing?.xml || '', diagrams, diagramIds, onOpen, edit, onClose, onSave }
}
