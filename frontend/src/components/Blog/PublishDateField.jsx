import { useTranslation } from 'react-i18next'
import { INPUT } from '../../lib/ui'

/** A post's publish date, which its blog lists it by. */
export default function PublishDateField({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="publish-date-field">
      <label htmlFor="publish-date">{t('blog.publishDate')}</label>
      <input
        id="publish-date"
        type="datetime-local"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby="publish-date-hint"
        className={INPUT}
      />
      <p id="publish-date-hint">{t('blog.publishDateHint')}</p>
    </div>
  )
}
