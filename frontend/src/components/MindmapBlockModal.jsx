import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Modal from './Modal'
import MindmapView from './MindmapView'
import MindmapLayoutSelect from './MindmapLayoutSelect'
import { INPUT } from '../lib/ui'

const INDENT = '  '

/**
 * Indent (or outdent) every line the selection touches by INDENT. A selection
 * that ends at the very start of a line leaves that line alone, as code
 * editors do. Returns the new value and selection.
 */
function shiftLines(value, start, end, outdent) {
  const first = value.lastIndexOf('\n', start - 1) + 1
  const lastEnd = end > start && value[end - 1] === '\n' ? end - 1 : end
  const lineEnd = value.indexOf('\n', lastEnd)
  const last = lineEnd === -1 ? value.length : lineEnd
  const lines = value.slice(first, last).split('\n')
  const shifted = lines.map((line) => {
    if (!outdent) return INDENT + line
    const leading = line.match(/^ {0,2}/)[0].length
    return line.slice(leading)
  })
  const firstDelta = shifted[0].length - lines[0].length
  const totalDelta = shifted.join('\n').length - lines.join('\n').length
  return {
    value: value.slice(0, first) + shifted.join('\n') + value.slice(last),
    start: Math.max(first, start + firstDelta),
    end: Math.max(first, end + totalDelta),
  }
}

/** Edits one ```mindmap block of an article: source on the left, live preview on the right. */
export default function MindmapBlockModal({ open, initial, isNew, onSave, onClose }) {
  if (!open) return null
  return <MindmapBlockForm initial={initial} isNew={isNew} onSave={onSave} onClose={onClose} />
}

function MindmapBlockForm({ initial, isNew, onSave, onClose }) {
  const { t } = useTranslation()
  const [content, setContent] = useState(initial.content)
  const [layout, setLayout] = useState(initial.layout)
  const canSave = content.trim() !== ''
  const sourceRef = useRef(null)
  const pendingSelectionRef = useRef(null)

  // 受控 textarea 換值後游標會跳到最後，等新值畫上去再把選取範圍放回來
  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current
    if (!selection || !sourceRef.current) return
    pendingSelectionRef.current = null
    sourceRef.current.setSelectionRange(selection.start, selection.end)
  }, [content])

  // 清單靠縮排表示層級，Tab 拿來縮排；離開內容欄用 Esc 關閉視窗
  const handleSourceKeyDown = (e) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const box = e.currentTarget
    const next = shiftLines(box.value, box.selectionStart, box.selectionEnd, e.shiftKey)
    if (next.value === box.value) return
    pendingSelectionRef.current = { start: next.start, end: next.end }
    setContent(next.value)
  }

  return (
    <Modal
      onClose={onClose}
      className="max-w-6xl h-[85vh] flex flex-col overflow-hidden"
      aria-labelledby="mindmap-block-modal-title"
    >
      <div className="px-5 py-4 border-b border-border flex items-center gap-3">
        <h2 id="mindmap-block-modal-title" className="text-lg font-semibold text-text">
          {isNew ? t('mindmap.blockModal.insertTitle') : t('mindmap.blockModal.editTitle')}
        </h2>
        <div className="ml-auto">
          <MindmapLayoutSelect value={layout} onChange={setLayout} />
        </div>
      </div>
      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[2fr_3fr]">
        <textarea
          ref={sourceRef}
          aria-label={t('mindmap.blockModal.source')}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleSourceKeyDown}
          spellCheck={false}
          autoFocus
          className={`${INPUT} m-4 font-mono resize-none min-h-[10rem]`}
        />
        <div className="min-h-0 overflow-auto p-4 border-t md:border-t-0 md:border-l border-border">
          <MindmapView content={content} title="" layout={layout} />
        </div>
      </div>
      <div className="px-5 py-3 border-t border-border flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-quiet">
          {t('mindmap.blockModal.cancel')}
        </button>
        <button
          type="button"
          onClick={() => onSave({ content, layout })}
          disabled={!canSave}
          className="btn-primary"
        >
          {t('mindmap.blockModal.save')}
        </button>
      </div>
    </Modal>
  )
}
