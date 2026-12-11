import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useAsync from '../hooks/useAsync'
import { Notice } from '../components/ui'
import { errDetail } from '../lib/ui'
import { ReviewStatusChip } from '../components/PageReview'
import { reviewDueText } from '../lib/review'
import PageHeading from '../components/PageHeading'

/** Pages with periodic review turned on, most urgent first. */
export default function Reviews() {
  const { t } = useTranslation()
  const [scope, setScope] = useState('all') // 'all' | 'mine'
  const { data: items = [], loading, error: loadError } = useAsync(
    () => api.get('/reviews', { params: { scope } }).then((res) => res.data.items || []), [scope],
  )
  const error = loadError && errDetail(loadError, t('reviews.failedLoad'))

  const tabCls = (active) =>
    `h-8 px-3 rounded-lg text-sm font-medium transition-colors ${
      active ? 'bg-primary-soft text-sidebar-active-text' : 'text-text-secondary hover:text-text hover:bg-surface-hover'
    }`

  return (
    <div className="page-frame">
      <PageHeading title={t('reviews.title')} intro={t('reviews.intro')} />

      <div className="flex gap-1 mb-4" role="tablist">
        <button role="tab" aria-selected={scope === 'all'} className={tabCls(scope === 'all')} onClick={() => setScope('all')}>
          {t('reviews.all')}
        </button>
        <button role="tab" aria-selected={scope === 'mine'} className={tabCls(scope === 'mine')} onClick={() => setScope('mine')}>
          {t('reviews.mine')}
        </button>
      </div>

      {error && <Notice className="mb-4 px-3 py-2">{error}</Notice>}

      {loading ? (
        <div className="text-text-secondary">{t('common.loading')}</div>
      ) : items.length === 0 ? (
        <div className="ruled-empty">
          {scope === 'mine' ? t('reviews.emptyMine') : t('reviews.empty')}
        </div>
      ) : (
        <ul className="ruled-list divide-y divide-border">
          {items.map((item) => (
            <li key={item.page_id} className="py-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <Link to={`/page/${item.slug}`} className="font-medium text-text hover:text-primary min-w-0 flex-1 truncate">
                {item.title}
              </Link>
              <ReviewStatusChip status={item.status} />
              <span className="text-text-secondary whitespace-nowrap">{reviewDueText(t, item)}</span>
              <span className="text-text-secondary w-32 truncate">
                {item.owner_username ? (
                  <Link to={`/u/${encodeURIComponent(item.owner_username)}`} className="hover:text-text hover:underline">
                    {item.owner_name || item.owner_username}
                  </Link>
                ) : t('review.noOwner')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
