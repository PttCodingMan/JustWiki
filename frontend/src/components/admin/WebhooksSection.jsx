import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Card, DataTable, Badge } from '../ui'
import useAsync from '../../hooks/useAsync'
import { INPUT, BTN, BTN_SM, LINK_BTN, DEL_BTN, TD, errDetail, isTrue } from '../../lib/ui'
import { askConfirm } from '../../lib/askConfirm'
import { attempt, list } from './request'

const WEBHOOK_EVENTS = ['page.created', 'page.updated', 'page.deleted', 'page.review_due']
const DEFAULT_WEBHOOK_FORM = { name: '', url: '', events: [...WEBHOOK_EVENTS], is_active: true }

export default function WebhooksSection() {
  const { t } = useTranslation()
  const { data: hooks = [], reload } = useAsync(() => api.get('/webhooks').then(list))
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(DEFAULT_WEBHOOK_FORM)
  const [error, setError] = useState('')

  const resetForm = () => {
    setForm(DEFAULT_WEBHOOK_FORM)
    setShowForm(false)
    setError('')
  }

  const toggleEvent = (ev) => setForm((f) => ({
    ...f,
    events: f.events.includes(ev) ? f.events.filter((e) => e !== ev) : [...f.events, ev],
  }))

  const handleCreate = async (e) => {
    e.preventDefault()
    setError('')
    if (!form.name.trim() || !form.url.trim() || form.events.length === 0) {
      setError(t('admin.webhooks.validation'))
      return
    }
    try {
      await api.post('/webhooks', {
        name: form.name.trim(),
        url: form.url.trim(),
        events: form.events.join(','),
        is_active: form.is_active,
      })
      resetForm()
      reload()
    } catch (err) {
      setError(errDetail(err, t('admin.webhooks.createFailed')))
    }
  }

  const handleToggleActive = (h) => attempt(async () => {
    await api.put(`/webhooks/${h.id}`, { is_active: !isTrue(h.is_active) })
    reload()
  }, t('admin.webhooks.updateFailed'))

  const handleDelete = async (h) => {
    if (!(await askConfirm({ title: t('admin.webhooks.confirmDelete', { name: h.name }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(async () => {
      await api.delete(`/webhooks/${h.id}`)
      reload()
    }, t('admin.webhooks.deleteFailed'))
  }

  return (
    <Card
      title={t('admin.webhooks.title')}
      intro={t('admin.webhooks.intro')}
      actions={<button onClick={() => setShowForm((s) => !s)} className={BTN_SM}>{t('admin.webhooks.add')}</button>}
    >
      {showForm && (
        <form onSubmit={handleCreate} className="mb-4 p-4 border border-border rounded-lg space-y-3">
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={t('admin.webhooks.namePlaceholder')}
            className={`w-full ${INPUT}`}
          />
          <input
            type="url"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder={t('admin.webhooks.urlPlaceholder')}
            className={`w-full ${INPUT}`}
          />
          <div className="flex flex-wrap gap-3">
            {WEBHOOK_EVENTS.map((ev) => (
              <label key={ev} className="flex items-center gap-1.5 text-sm text-text">
                <input type="checkbox" checked={form.events.includes(ev)} onChange={() => toggleEvent(ev)} />
                {ev}
              </label>
            ))}
          </div>
          {error && <div className="text-sm text-red-500" role="alert">{error}</div>}
          <div className="flex gap-2">
            <button type="submit" className={BTN}>{t('admin.webhooks.create')}</button>
            <button type="button" onClick={resetForm} className="px-4 py-2 text-text-secondary rounded-lg text-sm hover:bg-surface-hover">
              {t('admin.webhooks.cancel')}
            </button>
          </div>
        </form>
      )}

      {hooks.length === 0 ? (
        <div className="text-center py-6 text-text-secondary text-sm">{t('admin.webhooks.empty')}</div>
      ) : (
        <DataTable cols={['name', 'url', 'events', 'status', 'actions'].map((c) => t(`admin.webhooks.col.${c}`))}>
          {hooks.map((h) => {
            const active = isTrue(h.is_active)
            return (
              <tr key={h.id} className="border-b border-border">
                <td className={`${TD} text-text`}>{h.name}</td>
                <td className={`${TD} text-text-secondary max-w-[16rem] truncate`} title={h.url}>{h.url}</td>
                <td className={`${TD} text-text-secondary`}>{h.events}</td>
                <td className={TD}>
                  <Badge ok={active}>{active ? t('admin.webhooks.status.active') : t('admin.webhooks.status.disabled')}</Badge>
                </td>
                <td className={`${TD} text-right whitespace-nowrap`}>
                  <button onClick={() => handleToggleActive(h)} className={LINK_BTN}>
                    {active ? t('admin.webhooks.disable') : t('admin.webhooks.enable')}
                  </button>
                  <button onClick={() => handleDelete(h)} className={DEL_BTN}>{t('admin.webhooks.delete')}</button>
                </td>
              </tr>
            )
          })}
        </DataTable>
      )}
    </Card>
  )
}
