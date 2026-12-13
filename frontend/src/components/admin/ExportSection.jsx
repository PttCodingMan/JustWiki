import { useTranslation } from 'react-i18next'
import { Card } from '../ui'
import { BTN } from '../../lib/ui'

export default function ExportSection() {
  const { t } = useTranslation()
  return (
    <Card title={t('admin.export.title')}>
      <p className="text-sm text-text-secondary mb-3">{t('admin.export.intro')}</p>
      <button onClick={() => window.open('/api/export/site?format=html', '_blank')} className={BTN}>
        {t('admin.export.btn')}
      </button>
    </Card>
  )
}
