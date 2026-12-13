import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import Editor from '../Editor/Editor'
import Modal from '../Modal'
import { Card, DataTable } from '../ui'
import useAsync from '../../hooks/useAsync'
import { INPUT, BTN, BTN_SM, BTN_GO, DEL_BTN, TD, SUB_FORM, errDetail, fmtDate } from '../../lib/ui'
import { askConfirm } from '../../lib/askConfirm'
import { attempt } from './request'

const EMPTY_TEMPLATE = { name: '', description: '', content_md: '' }

function TemplateFields({ value, onChange, cls }) {
  const { t } = useTranslation()
  const set = (key) => (e) => onChange((prev) => ({ ...prev, [key]: e.target.value }))
  return <>
    <input type="text" placeholder={t('admin.templates.namePlaceholder')} value={value.name} onChange={set('name')} required className={`${cls} ${INPUT}`} />
    <input type="text" placeholder={t('admin.templates.descriptionPlaceholder')} value={value.description} onChange={set('description')} className={`${cls} ${INPUT}`} />
  </>
}

export default function TemplatesSection() {
  const { t } = useTranslation()
  const { data: templates = [], reload } = useAsync(() => api.get('/templates').then((r) => r.data || []))
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState(EMPTY_TEMPLATE)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)

  const save = (data, request, done, fallback) => async (e) => {
    e.preventDefault()
    setError('')
    if (!data.content_md.trim()) {
      setError(t('admin.templates.contentRequired'))
      return
    }
    try {
      await request()
      done()
      reload()
    } catch (err) {
      setError(errDetail(err, fallback))
    }
  }

  const handleCreate = save(form, () => api.post('/templates', form), () => {
    setForm(EMPTY_TEMPLATE)
    setShowCreate(false)
  }, t('admin.templates.createFailed'))

  const handleUpdate = editing && save(editing, () => api.put(`/templates/${editing.id}`, {
    name: editing.name,
    description: editing.description,
    content_md: editing.content_md,
  }), () => setEditing(null), t('admin.templates.saveFailed'))

  const handleDelete = async (id) => {
    if (!(await askConfirm({ title: t('admin.templates.confirmDelete'), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/templates/${id}`)
      reload()
    }, t('admin.templates.deleteFailed'))
  }

  const editor = (value, setValue, minH, key) => (
    <div className={`border border-border rounded-lg overflow-hidden ${minH} max-h-[400px] overflow-y-auto bg-surface`}>
      <Editor key={key} defaultValue={value.content_md} onChange={(md) => setValue((prev) => prev && { ...prev, content_md: md })} />
    </div>
  )
  const buttons = (submitCls, submitLabel, onCancel) => (
    <div className="flex items-center gap-3">
      <button type="submit" className={submitCls}>{submitLabel}</button>
      <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-text-secondary hover:text-text">
        {t('admin.templates.cancel')}
      </button>
    </div>
  )
  const errorLine = error && <p className="text-sm text-red-600">{error}</p>

  return (
    <Card
      title={t('admin.templates.title')}
      actions={
        <button onClick={() => { setShowCreate(!showCreate); setForm(EMPTY_TEMPLATE); setError('') }} className={BTN_SM}>
          {t('admin.templates.addTemplate')}
        </button>
      }
    >
      {showCreate && (
        <form onSubmit={handleCreate} className={`${SUB_FORM} space-y-3`}>
          <div className="flex flex-col sm:flex-row gap-3"><TemplateFields value={form} onChange={setForm} cls="flex-1" /></div>
          {editor(form, setForm, 'min-h-[200px]')}
          {buttons(BTN_GO, t('admin.templates.create'), () => { setShowCreate(false); setForm(EMPTY_TEMPLATE); setError('') })}
          {errorLine}
        </form>
      )}

      {templates.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('admin.templates.empty')}</p>
      ) : (
        <DataTable cols={['name', 'description', 'created', 'actions'].map((c) => t(`admin.templates.col.${c}`))}>
          {templates.map((tmpl) => (
            <tr key={tmpl.id} className="border-b border-border">
              <td className={`${TD} text-text`}>{tmpl.name}</td>
              <td className={`${TD} text-text-secondary`}>{tmpl.description || '-'}</td>
              <td className={`${TD} text-text-secondary`}>{fmtDate(tmpl.created_at)}</td>
              <td className={`${TD} text-right whitespace-nowrap`}>
                <button
                  onClick={() => { setEditing({ id: tmpl.id, name: tmpl.name, description: tmpl.description, content_md: tmpl.content_md }); setError('') }}
                  className="text-primary hover:underline text-sm mr-3"
                >
                  {t('admin.templates.edit')}
                </button>
                <button onClick={() => handleDelete(tmpl.id)} className={DEL_BTN}>{t('admin.templates.delete')}</button>
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      {editing && (
        <Modal className="max-w-3xl">
          <form onSubmit={handleUpdate} className="p-6 space-y-3">
            <h3 className="text-lg font-semibold text-text">{t('admin.templates.editTitle')}</h3>
            <TemplateFields value={editing} onChange={setEditing} cls="w-full" />
            {editor(editing, setEditing, 'min-h-[250px]', editing.id)}
            {buttons(BTN, t('admin.templates.save'), () => { setEditing(null); setError('') })}
            {errorLine}
          </form>
        </Modal>
      )}
    </Card>
  )
}
