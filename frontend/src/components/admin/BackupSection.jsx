import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { Card, Notice } from '../ui'
import { BTN_SM_ALT, BTN_DANGER, errDetail } from '../../lib/ui'
import { askConfirm } from '../../lib/askConfirm'
import AutoBackup from './AutoBackup'
import GitBackup from './GitBackup'
import SyncTargets from './SyncTargets'

export default function BackupSection() {
  const { t } = useTranslation()
  const [restoring, setRestoring] = useState(false)
  const [message, setMessage] = useState(null)
  const fileRef = useRef(null)

  const handleRestore = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    if (!(await askConfirm({ title: t('admin.backup.confirmReplace'), confirmLabel: t('admin.backup.restoreBtn'), variant: 'danger' }))) return

    setRestoring(true)
    setMessage(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      await api.post('/backup/restore', formData)
      setMessage({ type: 'success', text: t('admin.backup.restoreSuccess') })
      setTimeout(() => window.location.reload(), 1500)
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.backup.restoreFailed')) })
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Card title={t('admin.backup.title')}>
      <AutoBackup />
      <div className="mt-6 pt-6 border-t border-hairline">
        <GitBackup />
      </div>
      <div className="mt-6 pt-6 border-t border-hairline">
        <SyncTargets />
      </div>
      <div className="flex flex-col sm:flex-row gap-4 mt-6 pt-6 border-t border-hairline">
        <div className="flex-1">
          <h3 className="text-sm font-medium text-text mb-2">{t('admin.backup.downloadTitle')}</h3>
          <p className="text-sm text-text-secondary mb-3">{t('admin.backup.downloadHint')}</p>
          <button onClick={() => window.open('/api/backup', '_blank')} className={BTN_SM_ALT}>
            {t('admin.backup.downloadBtn')}
          </button>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-medium text-text mb-2">{t('admin.backup.restoreTitle')}</h3>
          <p className="text-sm text-text-secondary mb-3">{t('admin.backup.restoreHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept=".zip" className="text-sm min-w-0" />
            <button onClick={handleRestore} disabled={restoring} className={`shrink-0 ${BTN_DANGER}`}>
              {restoring ? t('admin.backup.restoring') : t('admin.backup.restoreBtn')}
            </button>
          </div>
        </div>
      </div>
      {message && <Notice type={message.type}>{message.text}</Notice>}
    </Card>
  )
}
