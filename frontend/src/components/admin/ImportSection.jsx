import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import usePages from '../../store/usePages'
import api from '../../api/client'
import { Card, Notice } from '../ui'
import { flattenTree } from '../../lib/pageTree'
import { INPUT, BTN, errDetail } from '../../lib/ui'

const IMPORT_SOURCES = ['auto', 'markdown', 'obsidian', 'hackmd', 'wikijs', 'notion']

export default function ImportSection() {
  const { t } = useTranslation()
  const tree = usePages((s) => s.tree)
  const fetchTree = usePages((s) => s.fetchTree)
  const [source, setSource] = useState('auto')
  const [parentSlug, setParentSlug] = useState('')
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(null)
  const [report, setReport] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    fetchTree().catch(() => {})
  }, [fetchTree])

  const handleImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setImporting(true)
    setError(null)
    setReport(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('source', source)
      if (parentSlug) formData.append('parent_slug', parentSlug)
      const res = await api.post('/import', formData)
      setReport(res.data)
      if (fileRef.current) fileRef.current.value = ''
      fetchTree().catch(() => {})
    } catch (err) {
      setError(errDetail(err, t('admin.import.failed')))
    } finally {
      setImporting(false)
    }
  }

  const select = (id, label, value, onChange, options) => (
    <div>
      <label className="block text-sm font-medium text-text mb-1" htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`w-full ${INPUT}`}>
        {options}
      </select>
    </div>
  )

  return (
    <Card title={t('admin.import.title')} intro={t('admin.import.intro')}>
      <div className="grid gap-4 sm:grid-cols-2">
        {select('import-source', t('admin.import.source'), source, setSource,
          IMPORT_SOURCES.map((s) => <option key={s} value={s}>{t(`admin.import.sources.${s}`)}</option>))}
        {select('import-parent', t('admin.import.parent'), parentSlug, setParentSlug, <>
          <option value="">{t('admin.import.parentRoot')}</option>
          {flattenTree(tree).map((p) => (
            <option key={p.slug} value={p.slug}>{`${'\u00a0\u00a0'.repeat(p.depth)}${p.title}`}</option>
          ))}
        </>)}
      </div>
      <p className="text-xs text-text-secondary mt-3">{t('admin.import.hint')}</p>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <input ref={fileRef} type="file" accept=".zip,.md,.markdown" className="text-sm" />
        <button onClick={handleImport} disabled={importing} className={BTN}>
          {importing ? t('admin.import.importing') : t('admin.import.btn')}
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      {report && (
        <Notice type="success">
          <p>{t('admin.import.success', { pages: report.pages_created, media: report.media_imported })}</p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {report.root_pages.map((p) => (
              <li key={p.slug}>
                <Link to={`/page/${p.slug}`} className="underline">{p.title}</Link>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {report && report.warnings.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-text-secondary">
            {t('admin.import.warnings', { count: report.warnings.length + report.warnings_truncated })}
          </summary>
          <ul className="mt-2 max-h-64 overflow-auto space-y-1 text-xs text-text-secondary">
            {report.warnings.map((w, i) => (
              <li key={i}>
                {w.file && <code className="mr-1">{w.file}</code>}
                {w.message}
              </li>
            ))}
            {report.warnings_truncated > 0 && (
              <li>{t('admin.import.moreWarnings', { count: report.warnings_truncated })}</li>
            )}
          </ul>
        </details>
      )}
    </Card>
  )
}
