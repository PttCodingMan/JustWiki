import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import SectionRail from '../components/SectionRail'
import PageHeading from '../components/PageHeading'
import SiteSettingsSection from '../components/admin/SiteSettingsSection'
import EmailSection from '../components/admin/EmailSection'
import BackupSection from '../components/admin/BackupSection'
import ImportSection from '../components/admin/ImportSection'
import ExportSection from '../components/admin/ExportSection'
import WebhooksSection from '../components/admin/WebhooksSection'
import UsersSection from '../components/admin/UsersSection'
import GroupsSection from '../components/admin/GroupsSection'
import LibrarySection from '../components/admin/LibrarySection'
import TemplatesSection from '../components/admin/TemplatesSection'

export default function Admin() {
  const { t } = useTranslation()
  const { user } = useAuth()

  if (user?.role !== 'admin') {
    return <div className="text-center text-text-secondary mt-8">{t('admin.adminRequired')}</div>
  }

  const sections = [
    ['site', SiteSettingsSection],
    ['email', EmailSection],
    ['users', UsersSection],
    ['groups', GroupsSection],
    ['templates', TemplatesSection],
    ['library', LibrarySection],
    ['webhooks', WebhooksSection],
    ['import', ImportSection],
    ['backup', BackupSection],
    ['export', ExportSection],
  ].map(([key, Section]) => ({ id: `admin-${key}`, title: t(`admin.${key}.title`), Section }))

  return (
    <div className="page-frame page-frame--rail">
      <div className="min-w-0 sheet-stack">
        <PageHeading title={t('admin.title')} />
        {sections.map((section) => (
          <div key={section.id} id={section.id} className="scroll-mt-6">
            <section.Section />
          </div>
        ))}
      </div>
      <SectionRail sections={sections} />
    </div>
  )
}
