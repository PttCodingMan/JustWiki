import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import useAsync from '../../hooks/useAsync'
import { errDetail } from '../../lib/ui'
import MfaSetup, { CODE_INPUT, MfaAlert } from './MfaSetup'
import RecoveryCodeSlip from './RecoveryCodeSlip'

// 剩下幾組時提醒使用者重新產生，免得最後一組用完才發現。
const LOW_RECOVERY_CODES = 3

const ACTIONS = {
  regen: { url: '/auth/mfa/recovery-codes', submit: 'mfa.regen.submit', intro: 'mfa.regen.intro' },
  disable: { url: '/auth/mfa/disable', submit: 'mfa.disable.submit', intro: 'mfa.disable.intro' },
}

function ConfirmWithCode({ action, onConfirmed, onCancel }) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const spec = ACTIONS[action]

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api.post(spec.url, { code: code.trim() })
      onConfirmed(res.data)
    } catch (err) {
      setCode('')
      const status = err?.response?.status
      if (status === 400) setError(t('mfa.invalidEither'))
      else if (status === 429) setError(t('mfa.tooManyAttempts'))
      else setError(errDetail(err, t('mfa.actionFailed')))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mfa-confirm space-y-3 animate-pop">
      <p className="text-sm text-text-secondary leading-relaxed">{t(spec.intro)}</p>
      {error && <MfaAlert>{error}</MfaAlert>}
      <div className="max-w-xs">
        <label htmlFor="mfa-confirm-code" className="block text-[13px] font-medium text-text-secondary mb-1.5">
          {t('mfa.confirmLabel')}
        </label>
        <input
          id="mfa-confirm-code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={24}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className={CODE_INPUT}
          autoFocus
          required
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={action === 'disable' ? 'btn-danger' : 'btn-primary'}>
          {t(spec.submit)}
        </button>
        <button type="button" onClick={onCancel} className="btn-quiet">{t('mfa.cancel')}</button>
      </div>
    </form>
  )
}

export default function MfaCard({ username }) {
  const { t } = useTranslation()
  const statusQ = useAsync(() => api.get('/auth/mfa').then((res) => res.data))
  const status = statusQ.data
  const [action, setAction] = useState(null)
  const [slipCodes, setSlipCodes] = useState(null)
  const [notice, setNotice] = useState('')

  const finish = (message) => {
    setAction(null)
    setSlipCodes(null)
    setNotice(message)
    statusQ.reload()
  }

  const confirmed = (data) => {
    if (action === 'regen') {
      setAction(null)
      setSlipCodes(data.recovery_codes)
    } else {
      finish(t('mfa.disable.done'))
    }
  }

  const remaining = status?.recovery_codes_remaining ?? 0

  let body
  if (!status) {
    body = statusQ.error
      ? <MfaAlert>{errDetail(statusQ.error, t('mfa.failedLoad'))}</MfaAlert>
      : <p className="text-sm text-text-secondary">{t('common.loading')}</p>
  } else if (slipCodes) {
    body = <RecoveryCodeSlip codes={slipCodes} username={username} onDone={() => finish(t('mfa.signedOutElsewhere'))} />
  } else if (!status.enabled) {
    body = (
      <div className="space-y-4">
        <p className="text-sm text-text-secondary leading-relaxed max-w-[62ch] text-pretty">{t('mfa.introOff')}</p>
        <MfaSetup onEnabled={(codes) => { setSlipCodes(codes); statusQ.reload() }} />
      </div>
    )
  } else {
    body = (
      <div className="space-y-4">
        <p className="text-sm text-text-secondary leading-relaxed max-w-[62ch] text-pretty">{t('mfa.introOn')}</p>
        <p className={`text-sm ${remaining <= LOW_RECOVERY_CODES ? 'text-text' : 'text-text-secondary'}`}>
          <span className="font-medium">{t('mfa.remaining', { count: remaining })}</span>
          {remaining <= LOW_RECOVERY_CODES && <span className="text-text-secondary"> {t('mfa.lowCodes')}</span>}
        </p>
        {status.required && <p className="text-sm text-text-secondary">{t('mfa.requiredNote')}</p>}
        {action ? (
          <ConfirmWithCode action={action} onConfirmed={confirmed} onCancel={() => setAction(null)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setNotice(''); setAction('regen') }} className="btn-quiet">
              {t('mfa.regen.open')}
            </button>
            {!status.required && (
              <button type="button" onClick={() => { setNotice(''); setAction('disable') }} className="btn-quiet">
                {t('mfa.disable.open')}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <section className="bg-surface rounded-2xl shadow-sm border border-hairline p-6" aria-labelledby="mfa-card-title">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 id="mfa-card-title" className="section-title">{t('mfa.title')}</h2>
        {status && (
          <span className={status.enabled ? 'mfa-state-on' : 'mfa-state-off'}>
            {t(status.enabled ? 'mfa.stateOn' : 'mfa.stateOff')}
          </span>
        )}
      </div>
      {notice && (
        <p role="status" className="mb-4 text-sm text-green-700 dark:text-green-300 bg-green-500/10 ring-1 ring-inset ring-green-500/25 rounded-lg px-3 py-2.5">
          {notice}
        </p>
      )}
      {body}
    </section>
  )
}
