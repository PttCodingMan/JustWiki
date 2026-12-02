import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useSettings from '../store/useSettings'
import { BTN } from '../lib/ui'

// Landing page for the link at the bottom of every email digest. The click
// alone must not unsubscribe: mail scanners open links, so a person confirms.
export default function Unsubscribe() {
  const { t } = useTranslation()
  const siteName = useSettings((s) => s.site_name)
  const [params] = useSearchParams()
  const token = params.get('token')
  const [state, setState] = useState(token ? 'ask' : 'invalid')

  const confirm = async () => {
    setState('sending')
    try {
      await api.post('/digest/unsubscribe', null, { params: { token } })
      setState('done')
    } catch {
      setState('invalid')
    }
  }

  return (
    <main className="min-h-screen grid place-items-center bg-bg px-4">
      <div className="w-full max-w-md bg-surface rounded-2xl shadow-sm border border-hairline p-8 space-y-4">
        <p className="text-xs uppercase tracking-wider text-text-secondary">{siteName}</p>
        <h1 className="page-title">{t('unsubscribe.title')}</h1>
        {state === 'invalid' && <p className="text-sm text-text">{t('unsubscribe.invalid')}</p>}
        {state === 'done' && <p className="text-sm text-text">{t('unsubscribe.done')}</p>}
        {(state === 'ask' || state === 'sending') && (
          <>
            <p className="text-sm text-text">{t('unsubscribe.confirmText')}</p>
            <button type="button" onClick={confirm} disabled={state === 'sending'} className={BTN}>
              {t('unsubscribe.confirm')}
            </button>
          </>
        )}
        <p className="text-xs text-text-secondary">
          {t('unsubscribe.profileHintBefore')}
          <Link to="/profile" className="text-primary hover:underline">{t('unsubscribe.profileLink')}</Link>
          {t('unsubscribe.profileHintAfter')}
        </p>
      </div>
    </main>
  )
}
