import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useDismiss from '../hooks/useDismiss'
import { parseServerTime } from '../lib/format'

// 超過這個人數，作者看到的句子只列前兩個名字，其餘收進可展開的名單。
const MAX_INLINE_NAMES = 3

const nameOf = (u) => u.display_name || u.username

/**
 * 印章位置。沒蓋時是一圈淡淡的虛線，標出「蓋在這裡」；蓋了之後朱紅印面落下。
 * 印面的邊緣與筆畫用 SVG 雜訊扭曲一點點，看起來像真的印泥而不是向量圓圈。
 */
function ThanksSeal({ inked }) {
  const { t } = useTranslation()
  // useId 帶有冒號之類的字元，放進 CSS 的 url(#…) 會失效
  const filterId = `thanks-ink-${useId().replace(/[^\w-]/g, '')}`
  const text = t('thanks.seal')
  return (
    <span aria-hidden="true" className={`thanks-seal ${inked ? 'is-inked' : ''}`}>
      <svg className="thanks-seal-defs" width="0" height="0" focusable="false">
        <filter id={filterId} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="1" seed="7" result="grain" />
          <feComponentTransfer in="grain" result="speckle">
            <feFuncA type="discrete" tableValues="1 1 1 1 1 0.5 1 1" />
          </feComponentTransfer>
          <feComposite in="SourceGraphic" in2="speckle" operator="in" />
        </filter>
      </svg>
      <span className={`thanks-seal-ink ${text.length > 1 ? 'is-wide' : ''}`} style={{ '--ink-filter': `url(#${filterId})` }}>
        {/* 沒有適合刻成印面的單字的語系（英文）留空，改刻一個勾；字元 ✓ 的字形重心偏左下，放不正 */}
        {text || (
          <svg className="thanks-seal-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        )}
      </span>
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
      <ThanksSeal inked={thanked} />
      <p className="thanks-body">
        <span role="status" className="thanks-text">
          {thanked ? t('thanks.given', { author: authorName }) : t('thanks.prompt')}
        </span>
        <button type="button" onClick={toggle} className="thanks-action ink-link">
          {thanked ? t('thanks.withdraw') : t('thanks.give', { author: authorName })}
        </button>
      </p>
    </section>
  )
}

function ThanksReceived({ users }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const listId = useId()
  useDismiss(ref, open, () => setOpen(false))

  if (users.length === 0) return null
  const lang = i18n.resolvedLanguage || undefined
  const names = users.map(nameOf)
  const collapsed = names.length > MAX_INLINE_NAMES

  return (
    <section ref={ref} className="page-thanks no-print relative">
      <ThanksSeal inked />
      <p className="thanks-body">
        <span className="thanks-text">
          {collapsed
            ? t('thanks.fromMany', { first: names[0], second: names[1], rest: names.length - 2, total: names.length })
            : t('thanks.from', { names: new Intl.ListFormat(lang, { type: 'conjunction' }).format(names) })}
        </span>
        {collapsed && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((o) => !o)}
            className="thanks-action ink-link"
          >
            {t('thanks.showAll')}
          </button>
        )}
      </p>
      {open && (
        <div id={listId} className="thanks-list menu-surface">
          <p className="eyebrow px-3 pt-1 pb-2">{t('thanks.listLabel')}</p>
          <ul aria-label={t('thanks.listLabel')}>
            {users.map((u) => (
              <li key={u.id} className="flex items-baseline justify-between gap-4 px-3 py-1.5 text-[13px]">
                <span className="text-text truncate">{nameOf(u)}</span>
                <time dateTime={u.created_at} className="shrink-0 text-xs text-text-secondary tabular-nums">
                  {parseServerTime(u.created_at)?.toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' })}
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
