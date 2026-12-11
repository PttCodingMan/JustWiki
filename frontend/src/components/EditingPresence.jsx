import { useTranslation } from 'react-i18next'
import { parseServerTime } from '../lib/format'

const displayName = (e) => e.display_name || e.username

function namesOf(editors, lang) {
  return new Intl.ListFormat(lang, { type: 'conjunction' }).format(editors.map(displayName))
}

/** A fountain-pen nib, the mark for "someone is writing here". */
function PenNib(props) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M8 1.5 12.5 6 8 14.5 3.5 6z" />
      <path d="M8 6v3.2" />
      <circle cx="8" cy="10" r="0.6" fill="currentColor" />
    </svg>
  )
}

/** Inline note in a page's meta row: who is editing it right now. */
export function EditorsInline({ editors }) {
  const { t, i18n } = useTranslation()
  if (editors.length === 0) return null
  return (
    <span className="presence-inline">
      <PenNib className="presence-nib" />
      {t('presence.isEditing', { count: editors.length, names: namesOf(editors, i18n.language) })}
    </span>
  )
}

/** Notice above the editor when other people have the same page open. */
export function EditorsNotice({ editors }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const earliest = editors.length > 0 ? parseServerTime(editors[0].since) : null
  return (
    // 容器一直存在，有人加入時螢幕閱讀器才會唸出來
    <div role="status" aria-label={t('presence.otherEditors')}>
      {earliest && (
        <div className="presence-note">
          <PenNib className="presence-nib" />
          <div>
            <p className="font-medium text-text">
              {t('presence.alsoEditing', { count: editors.length, names: namesOf(editors, lang) })}
              <span className="text-text-secondary font-normal whitespace-nowrap">
                {' '}{t('presence.since', { time: earliest.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' }) })}
              </span>
            </p>
            <p className="text-text-secondary">{t('presence.conflictHint')}</p>
          </div>
        </div>
      )}
    </div>
  )
}
