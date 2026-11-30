import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import Modal from './Modal'
import MindmapView from './MindmapView'
import MindmapLayoutSelect from './MindmapLayoutSelect'
import { INPUT } from '../lib/ui'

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
          aria-label={t('mindmap.blockModal.source')}
          value={content}
          onChange={(e) => setContent(e.target.value)}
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
