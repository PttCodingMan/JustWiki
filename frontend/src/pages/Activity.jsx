import { useEffect, useId } from 'react'
import { Link } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import useActivity from '../store/useActivity'
import { parseServerTime } from '../lib/format'
import PageHeading from '../components/PageHeading'

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

// Newest first, as the API returns them; consecutive events on the same local
// day share one heading, like entries under a date in a diary.
function groupByDay(activities) {
  const days = []
  for (const a of activities) {
    const date = parseServerTime(a.created_at)
    const key = dayKey(date)
    const last = days[days.length - 1]
    if (last?.key === key) last.events.push(a)
    else days.push({ key, date, events: [a] })
  }
  return days
}

function daysAgo(date) {
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((startOf(new Date()) - startOf(date)) / 86_400_000)
}

function DayHeading({ id, date, lang }) {
  const ago = daysAgo(date)
  const sameYear = date.getFullYear() === new Date().getFullYear()
  const dateLabel = date.toLocaleDateString(lang, { month: 'long', day: 'numeric', year: sameYear ? undefined : 'numeric' })
  const weekday = date.toLocaleDateString(lang, { weekday: 'long' })
  // 今天、昨天用相對說法，其餘只寫星期；文字來自 Intl，不需要另外翻譯
  const relative = ago >= 0 && ago <= 1
    ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-ago, 'day')
    : weekday
  return (
    <h2 id={id} className="activity-day">
      <span className="activity-day-date">{dateLabel}</span>
      <span className="activity-day-note">{relative}</span>
    </h2>
  )
}

function EventSentence({ event }) {
  const { t, i18n } = useTranslation()
  const meta = event.metadata || {}
  const actor = event.username ? (
    <Link to={`/u/${encodeURIComponent(event.username)}`} className="font-medium text-text hover:underline">
      {event.display_name || event.username}
    </Link>
  ) : (
    <span className="font-medium text-text">{t('activity.system')}</span>
  )
  const targetName = meta.title || meta.name || meta.slug || `${event.target_type} #${event.target_id}`
  const target = event.target_type === 'page' && meta.slug && event.action !== 'deleted' ? (
    <Link to={`/page/${meta.slug}`} className="ink-link">{targetName}</Link>
  ) : (
    <span className="font-medium text-text">{targetName}</span>
  )
  const key = `activity.events.${event.action}`
  return (
    <Trans
      i18nKey={i18n.exists(key) ? key : 'activity.events.other'}
      values={{ action: event.action.replaceAll('_', ' ') }}
      components={{ user: actor, page: target }}
    />
  )
}

function Day({ day, lang }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="activity-day-block">
      <DayHeading id={headingId} date={day.date} lang={lang} />
      <ol>
        {day.events.map((a) => (
          <li key={a.id} className="activity-entry">
            <time dateTime={a.created_at} className="activity-time">
              {parseServerTime(a.created_at)?.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}
            </time>
            <p className="text-text-secondary"><EventSentence event={a} /></p>
          </li>
        ))}
      </ol>
    </section>
  )
}

export default function Activity() {
  const { t, i18n } = useTranslation()
  const { activities, stats, loading, fetchActivity, fetchStats } = useActivity()
  const lang = i18n.resolvedLanguage || undefined

  useEffect(() => {
    fetchActivity()
    fetchStats(true)
  }, [])

  const popular = stats?.top_viewed?.slice(0, 5) ?? []

  return (
    <div className="page-frame">
      <PageHeading title={t('activity.title')} />

      <div className="page-frame--rail">
        <div className="min-w-0">
          {loading ? (
            <div className="space-y-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-10" />)}</div>
          ) : activities.length === 0 ? (
            <p className="text-text-secondary py-8">{t('activity.noActivity')}</p>
          ) : (
            groupByDay(activities).map((day) => <Day key={day.key} day={day} lang={lang} />)
          )}
        </div>

        {popular.length > 0 && (
          <aside className="mt-14 lg:mt-0">
            <h2 className="eyebrow mb-3">{t('activity.popularPages')}</h2>
            <ol className="border-t border-border">
              {popular.map((p) => (
                <li key={p.id} className="border-b border-border">
                  <Link to={`/page/${p.slug}`} className="flex items-baseline justify-between gap-3 py-2.5 group">
                    <span className="text-sm text-text truncate group-hover:text-primary transition-colors">{p.title}</span>
                    <span className="text-xs text-text-secondary tabular-nums shrink-0">{t('common.views', { count: p.view_count })}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
    </div>
  )
}
