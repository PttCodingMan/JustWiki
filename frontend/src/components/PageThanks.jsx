import { useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import api from '../api/client'
import useDismiss from '../hooks/useDismiss'
import { parseUtc } from '../lib/review'

// 超過這個人數，作者看到的句子只列前兩個名字，其餘收進可展開的名單。
const MAX_INLINE_NAMES = 3

const nameOf = (u) => u.display_name || u.username

function ThanksSeal({ visible }) {
  const { t } = useTranslation()
  const text = t('thanks.seal')
  return (
    <span
      aria-hidden="true"
      className={`thanks-seal ${visible ? 'is-visible' : ''} ${text.length > 1 ? 'is-wide' : ''}`}
    >
      {text}
    </span>
  )
}

function ThanksGiver({ slug, authorName, initialThanked, onError }) {
  const { t } = useTranslation()
  const [thanked, setThanked] = useState(initialThanked)
  const busy = useRef(false)

  const toggle = async () => {
    // 請求還沒回來前再按一次，畫面會和伺服器狀態錯開
    if (busy.current) return
    busy.current = true
    const next = !thanked
    setThanked(next)
    try {
      if (next) await api.post(`/pages/${slug}/thanks`)
      else await api.delete(`/pages/${slug}/thanks`)
    } catch {
      setThanked(!next)
      onError?.(t(next ? 'thanks.failed' : 'thanks.withdrawFailed'))
    } finally {
      busy.current = false
    }
  }

  return (
    <section className="page-thanks no-print">
      <ThanksSeal visible={thanked} />
      <span role="status">
        {thanked ? t('thanks.given', { author: authorName }) : t('thanks.prompt')}
      </span>
      <button type="button" onClick={toggle} className="ink-link ms-2">
        {thanked ? t('thanks.withdraw') : t('thanks.give', { author: authorName })}
      </button>
    </section>
  )
}

function ThanksReceived({ users }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useDismiss(ref, open, () => setOpen(false))

  if (users.length === 0) return null
  const lang = i18n.resolvedLanguage || undefined
  const names = users.map(nameOf)

  return (
    <section ref={ref} className="page-thanks no-print relative">
      <ThanksSeal visible />
      <span>
        {names.length <= MAX_INLINE_NAMES ? (
          t('thanks.from', { names: new Intl.ListFormat(lang, { type: 'conjunction' }).format(names) })
        ) : (
          <Trans
            i18nKey="thanks.fromMany"
            values={{ first: names[0], second: names[1], rest: names.length - 2, total: names.length }}
            components={{
              more: <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="ink-link" />,
            }}
          />
        )}
      </span>
      {open && (
        <div className="menu-surface absolute left-0 top-full mt-2 z-20 w-64 max-w-full max-h-72 overflow-y-auto">
          <ul aria-label={t('thanks.listLabel')}>
            {users.map((u) => (
              <li key={u.id} className="flex items-baseline justify-between gap-3 px-3 py-1.5 text-[13px]">
                <span className="text-text truncate">{nameOf(u)}</span>
                <time dateTime={u.created_at} className="shrink-0 text-[11px] text-text-tertiary">
                  {parseUtc(u.created_at)?.toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' })}
                </time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/**
 * 文末的道謝區。後端只把道謝名單給作者（``thanks.users``），
 * 所以有沒有這個欄位就決定顯示作者版還是讀者版。
 */
export default function PageThanks({ slug, authorName, thanks, onError }) {
  if (!thanks) return null
  if (thanks.users) return <ThanksReceived users={thanks.users} />
  return (
    <ThanksGiver slug={slug} authorName={authorName} initialThanked={thanks.thanked_by_me} onError={onError} />
  )
}
