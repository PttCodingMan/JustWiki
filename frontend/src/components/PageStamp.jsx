import { useState } from 'react'

// Prototype only: local state + mock stampers, no API yet.
const MOCK_OTHERS = [
  { id: 2, name: '王小明' },
  { id: 3, name: 'Alice' },
  { id: 4, name: '陳怡君' },
]

export default function PageStamp({ initialStamped = false, me = '你' }) {
  const [stamped, setStamped] = useState(initialStamped)
  const [justStamped, setJustStamped] = useState(false)
  const people = stamped ? [{ id: 1, name: me }, ...MOCK_OTHERS] : MOCK_OTHERS

  const toggle = () => {
    setJustStamped(!stamped)
    setStamped(!stamped)
  }

  const names = people.slice(0, 2).map((p) => p.name).join('、')
  const rest = people.length - 2

  return (
    <section className="page-stamp no-print">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={stamped}
        title={stamped ? '收回印章' : '蓋章：這篇有幫助'}
        className={`page-stamp-seal ${stamped ? 'is-stamped' : ''} ${justStamped ? 'animate-stamp' : ''}`}
      >
        <span className="page-stamp-seal-inner">{stamped ? '有幫助' : '蓋章'}</span>
      </button>

      <div className="min-w-0">
        <p className="text-[15px] text-text">
          {stamped ? '已蓋章，作者會知道這篇幫上忙了。' : '這篇對你有幫助嗎？蓋個章讓作者知道。'}
        </p>
        <div className="mt-2 flex items-center gap-2 text-[13px] text-text-secondary">
          <span className="flex -space-x-1.5">
            {people.slice(0, 4).map((p) => (
              <span
                key={p.id}
                title={p.name}
                className="w-6 h-6 rounded-full bg-primary-soft text-sidebar-active-text ring-2 ring-surface flex items-center justify-center text-[11px] font-semibold"
              >
                {p.name[0].toUpperCase()}
              </span>
            ))}
          </span>
          <span>
            {names}{rest > 0 ? ` 等 ${people.length} 人` : ''}蓋了章
          </span>
        </div>
      </div>
    </section>
  )
}
