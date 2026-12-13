import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import useSettings from '../../store/useSettings'
import api from '../../api/client'
import { Card } from '../ui'
import { INPUT, BTN, BTN_SM_ALT, errDetail } from '../../lib/ui'

export default function EmailSection() {
  const { t } = useTranslation()
  const emailEnabled = useSettings((s) => s.email_enabled)
  const digestHour = useSettings((s) => s.digest_hour)
  const updateSettings = useSettings((s) => s.update)
  const [hour, setHour] = useState(digestHour)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const [testing, setTesting] = useState(false)
  const [testMessage, setTestMessage] = useState(null)

  useEffect(() => { setHour(digestHour) }, [digestHour])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      await updateSettings({ digest_hour: Number(hour) })
      setMessage({ type: 'success', text: t('admin.site.saveSuccess') })
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.site.saveFailed')) })
    } finally {
      setSaving(false)
    }
  }

  const sendTest = async () => {
    setTesting(true)
    setTestMessage(null)
    try {
      const res = await api.post('/settings/test-email')
      setTestMessage({ type: 'success', text: t('admin.email.testSent', { to: res.data.sent_to }) })
    } catch (err) {
      setTestMessage({ type: 'error', text: errDetail(err, t('admin.email.testFailed')) })
    } finally {
      setTesting(false)
    }
  }

  const status = (msg) => msg && (
    <span className={msg.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-red-600'}>
      {msg.text}
    </span>
  )

  return (
    <Card title={t('admin.email.title')} intro={t('admin.email.intro')}>
      {!emailEnabled ? (
        <p className="text-sm text-text">
          {t('admin.email.disabledBefore')} <code>SMTP_HOST</code> {t('admin.email.disabledAfter')}
        </p>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label htmlFor="admin-digest-hour" className="block text-sm font-medium text-text mb-1">
                {t('admin.email.digestHour')}
              </label>
              <input
                id="admin-digest-hour"
                type="number"
                min={0}
                max={23}
                required
                value={hour}
                onChange={(e) => setHour(e.target.value)}
                className={`w-32 ${INPUT}`}
              />
              <p className="text-xs text-text-secondary mt-1">
                {t('admin.email.digestHourHintBefore')} <code>TZ</code> {t('admin.email.digestHourHintAfter')}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={saving} className={BTN}>
                {saving ? t('admin.site.saving') : t('admin.site.save')}
              </button>
              {status(message)}
            </div>
          </form>
          <div className="pt-4 border-t border-hairline flex items-center gap-3 flex-wrap">
            <button type="button" onClick={sendTest} disabled={testing} className={BTN_SM_ALT}>
              {testing ? t('admin.email.testSending') : t('admin.email.test')}
            </button>
            {status(testMessage)}
          </div>
          <p className="text-xs text-text-secondary">{t('admin.email.testHint')}</p>
        </div>
      )}
    </Card>
  )
}
