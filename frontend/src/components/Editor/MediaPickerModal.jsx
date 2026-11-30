import { useEffect, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { formatBytes } from '../../lib/format'
import { INPUT, errDetail } from '../../lib/ui'
import useAsync from '../../hooks/useAsync'
import Modal from '../Modal'
import { Tabs } from '../ui'

const asList = (res) => (Array.isArray(res.data) ? res.data : [])

const buildMediaMarkdown = (item) => {
  const label = (item.original_name || '').replace(/[[\]()]/g, '')
  return item.mime_type?.startsWith('image/') ? `![${label}](${item.url})` : `[${label}](${item.url})`
}

function Tile({ title, onClick, preview, previewBg = 'bg-surface', name, meta }) {
  return (
    <button
      onClick={onClick}
      className="group text-left bg-surface-hover border border-border rounded-lg overflow-hidden hover:border-primary transition"
      title={title}
    >
      <div className={`aspect-video ${previewBg} flex items-center justify-center overflow-hidden`}>{preview}</div>
      <div className="p-2">
        <div className="text-xs text-text truncate" title={name}>{name}</div>
        <div className="text-[10px] text-text-secondary">{meta}</div>
      </div>
    </button>
  )
}

const placeholder = (text) => <span className="text-xs text-text-secondary px-2 text-center">{text}</span>

export default function MediaPickerModal({ open, onClose, onInsert }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('media')
  const [query, setQuery] = useState('')
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef(null)
  const media = useAsync(() => api.get('/media').then(asList), [open], { skip: !open || tab !== 'media' })
  const diagrams = useAsync(() => api.get('/diagrams').then(asList), [open], { skip: !open || tab !== 'diagrams' })

  useEffect(() => {
    // Reset to the media tab while closed so the next open starts fresh.
    if (!open) setTab('media')
    else setQuery('')
  }, [open, tab])

  if (!open) return null

  const handleUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await api.post('/media/upload', fd)
      // Insert right away and close
      onInsert(buildMediaMarkdown(res.data))
      onClose()
    } catch (err) {
      alert(errDetail(err, t('mediaPicker.uploadFailed')))
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const insert = (text) => { onInsert(text); onClose() }
  const isMedia = tab === 'media'
  const current = isMedia ? media : diagrams
  const all = current.data || []
  const q = query.trim().toLowerCase()
  const filtered = !q ? all : all.filter((x) => (isMedia
    ? x.original_name.toLowerCase().includes(q) || x.filename.toLowerCase().includes(q)
    : (x.name || '').toLowerCase().includes(q)))

  return (
    <Modal onClose={onClose} className="max-w-3xl max-h-[80vh] flex flex-col overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">{t('mediaPicker.title')}</h2>
        <button onClick={onClose} className="text-text-secondary hover:text-text" aria-label={t('mediaPicker.close')}>
          ✕
        </button>
      </div>

      <div className="px-5 py-3 border-b border-border flex items-center gap-2">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[['media', t('mediaPicker.tabMedia')], ['diagrams', t('mediaPicker.tabDiagrams')]]}
        />
      </div>

      <div className="px-5 py-3 border-b border-border flex items-center gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isMedia ? t('mediaPicker.searchMedia') : t('mediaPicker.searchDiagram')}
          className={`flex-1 ${INPUT}`}
        />
        {isMedia && (
          <>
            <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="px-3 py-2 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50"
            >
              {uploading ? t('mediaPicker.uploading') : t('mediaPicker.uploadNew')}
            </button>
          </>
        )}
      </div>

      <div className="flex-1 overflow-auto p-5">
        {current.loading && <p className="text-sm text-text-secondary">{t('common.loading')}</p>}
        {current.error && (
          <p className="text-sm text-red-600">
            {errDetail(current.error, t(isMedia ? 'mediaPicker.failedLoadMedia' : 'mediaPicker.failedLoadDiagrams'))}
          </p>
        )}

        {!current.loading && !current.error && (filtered.length === 0 ? (
          <p className="text-sm text-text-secondary">
            {all.length > 0 ? t('mediaPicker.noMatches') : t(isMedia ? 'mediaPicker.noMedia' : 'mediaPicker.noDiagrams')}
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {filtered.map((item) => (isMedia ? (
              <Tile
                key={item.id}
                onClick={() => insert(buildMediaMarkdown(item))}
                title={t('mediaPicker.insertMedia', { name: item.original_name })}
                preview={item.mime_type?.startsWith('image/')
                  ? <img src={item.url} alt={item.original_name} className="w-full h-full object-cover" />
                  : placeholder(item.mime_type || t('mediaPicker.fileFallback'))}
                name={item.original_name}
                meta={formatBytes(item.size_bytes)}
              />
            ) : (
              <Tile
                key={item.id}
                onClick={() => insert(`::drawio[${item.id}]`)}
                title={t('mediaPicker.insertDiagram', { id: item.id })}
                previewBg="bg-white"
                preview={item.has_svg
                  ? <img src={`/api/diagrams/${item.id}/svg`} alt={item.name} className="w-full h-full object-contain" />
                  : placeholder(t('mediaPicker.noPreview'))}
                name={item.name}
                meta={item.reference_count > 0
                  ? t('mediaPicker.usedByPages', { count: item.reference_count })
                  : t('mediaPicker.unused')}
              />
            )))}
          </div>
        ))}
      </div>
    </Modal>
  )
}
