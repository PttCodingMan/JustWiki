import { useCallback, useEffect, useState } from 'react'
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
