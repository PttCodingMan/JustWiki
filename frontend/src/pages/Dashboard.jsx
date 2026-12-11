import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import api from '../api/client'
import useAsync from '../hooks/useAsync'
import { errDetail } from '../lib/ui'
import PageHeading from '../components/PageHeading'

function useFormatters() {
  const { t } = useTranslation()
  const formatBytes = (bytes) => {
    if (bytes == null) return t('dashboard.na')
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }
  const formatPercent = (value) => {
    if (value == null) return t('dashboard.na')
    return `${value.toFixed(1)}%`
  }
  return { formatBytes, formatPercent }
}

// 主角是 wiki 自己的資料：長條只分資料庫和媒體。整顆磁碟（多半是主機上其他東西）只在下面附一行
function StorageBar({ db, media }) {
  const { t } = useTranslation()
  const { formatBytes } = useFormatters()
  const scale = (db || 0) + (media || 0)
  if (scale === 0) {
    return <p className="mt-5 text-sm text-text-secondary">{t('dashboard.noData')}</p>
  }
  return (
    <div className="mt-5">
      <div className="storage-bar">
        <div style={{ width: `${((db || 0) / scale) * 100}%`, background: 'var(--color-primary)' }} title={t('dashboard.legend.dbTitle', { size: formatBytes(db) })} />
        <div style={{ width: `${((media || 0) / scale) * 100}%`, background: 'var(--marker-ink)' }} title={t('dashboard.legend.mediaTitle', { size: formatBytes(media) })} />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-text-secondary tabular-nums">
        <LegendDot color="var(--color-primary)" label={t('dashboard.legend.db', { size: formatBytes(db) })} />
        <LegendDot color="var(--marker-ink)" label={t('dashboard.legend.media', { size: formatBytes(media) })} />
      </div>
    </div>
  )
}

function LegendDot({ color, label }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-block w-2.5 h-2.5 rounded-[2px]" style={{ background: color }} aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

function SpecRow({ label, value, sub }) {
  return (
    <div className="spec-row">
      <dt>{label}</dt>
      <dd>
        <span className="spec-value">{value}</span>
        {sub && <span className="spec-sub">{sub}</span>}
      </dd>
    </div>
  )
}

export default function Dashboard() {
  const { t } = useTranslation()
  const { formatBytes, formatPercent } = useFormatters()
  const { user } = useAuth()
  const { data: stats, loading, error: loadError, reload: load } = useAsync(
    () => api.get('/dashboard/stats').then((res) => res.data), [], { skip: user?.role !== 'admin' },
  )
  const error = loadError && errDetail(loadError, t('dashboard.failedLoad'))

  if (user?.role !== 'admin') {
    return <div className="text-center text-text-secondary mt-8">{t('dashboard.adminRequired')}</div>
  }

  const storage = stats?.storage
  const wikiBytes = storage ? (storage.db_size_bytes || 0) + (storage.media_size_bytes || 0) : null
  const diskKnown = storage?.disk_total_bytes > 0 && storage.disk_used_bytes != null

  const versionMatch = stats && stats.latest_version
    ? stats.app_version === stats.latest_version
    : null
  const versionStatusKey = {
    failed: 'dashboard.version.checkFailed',
    no_release: 'dashboard.version.noRelease',
    disabled: 'dashboard.version.disabled',
  }
  const versionSub = stats
    ? stats.latest_version
      ? versionMatch
        ? t('dashboard.version.upToDate')
        : t('dashboard.version.latest', { version: stats.latest_version })
      : t(versionStatusKey[stats.update_check_status])
    : null

  return (
    <div className="page-frame">
      <PageHeading
        title={t('dashboard.title')}
        actions={(
          <button type="button" onClick={load} disabled={loading} className="btn-quiet">
            {loading ? t('dashboard.refreshing') : t('dashboard.refresh')}
          </button>
        )}
      />

      {error && (
        <div className="p-3 rounded-lg text-sm bg-red-500/10 text-red-600 border border-red-500/25">
          {error}
        </div>
      )}

      {!stats && loading && <p className="text-sm text-text-secondary">{t('dashboard.loading')}</p>}

      {stats && (
        <div className="dashboard-sheets">
          <section className="sheet">
            <h2 className="section-title">{t('dashboard.storage')}</h2>
            <p className="mt-6 font-display text-[3.25rem] leading-none tracking-tight text-text tabular-nums">
              {storage ? formatBytes(wikiBytes) : t('dashboard.na')}
            </p>
            {storage && (
              <>
                <p className="mt-2 text-sm text-text-secondary">{t('dashboard.wikiDataLabel')}</p>
                <StorageBar db={storage.db_size_bytes} media={storage.media_size_bytes} />
                {diskKnown && (
                  <p className="mt-6 pt-4 border-t border-border text-[13px] text-text-secondary tabular-nums">
                    {t('dashboard.diskLine', {
                      free: formatBytes(storage.disk_total_bytes - storage.disk_used_bytes),
                      total: formatBytes(storage.disk_total_bytes),
                      percent: formatPercent((storage.disk_used_bytes / storage.disk_total_bytes) * 100),
                    })}
                  </p>
                )}
              </>
            )}
          </section>

          <section className="sheet">
            <h2 className="section-title">{t('dashboard.system')}</h2>
            <dl className="spec-list">
              <SpecRow label={t('dashboard.card.pages')} value={stats.page_count} sub={t('dashboard.card.usersSub', { count: stats.user_count })} />
              <SpecRow label={t('dashboard.card.version')} value={stats.app_version} sub={versionSub} />
              <SpecRow label={t('dashboard.card.runtime')} value={t('dashboard.card.pythonValue', { version: stats.python_version })} sub={t('dashboard.card.sqliteSub', { version: stats.sqlite_version })} />
            </dl>
          </section>
        </div>
      )}
    </div>
  )
}
