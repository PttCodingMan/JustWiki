import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import { errDetail } from '../../lib/ui'
import { AppCodeInput } from './CodeInput'

const KEY_GROUP = 4

function groupKey(secret) {
  return secret.match(new RegExp(`.{1,${KEY_GROUP}}`, 'g')).join(' ')
}

export const CODE_INPUT =
  'w-full h-11 px-3.5 rounded-lg border border-border bg-surface text-text outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-text-tertiary focus:border-primary focus:ring-4 focus:ring-primary/15 mfa-code-input'

export function MfaAlert({ children }) {
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300 bg-red-500/8 ring-1 ring-inset ring-red-500/20 rounded-lg px-3 py-2.5 animate-pop">
      {children}
    </p>
  )
}

function Step({ number, title, children }) {
  return (
    <li className="mfa-step">
      <span className="mfa-step-number" aria-hidden="true">{number}</span>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold text-text leading-snug">{title}</h3>
        <div className="mt-3">{children}</div>
      </div>
    </li>
  )
}

function ScanStep({ setup }) {
  const { t } = useTranslation()
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    // QR 一律深色點、白底：深色主題下反白的 QR 有些驗證器掃不到。
    // 只有啟用兩步驟驗證時才需要，不放進首次載入的 bundle
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(setup.otpauth_uri, { margin: 2, width: 360, color: { dark: '#1b1f27', light: '#ffffff' } }))
      .then((url) => { if (alive) setQr(url) })
      .catch(() => {})
    return () => { alive = false }
  }, [setup.otpauth_uri])

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(setup.secret)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* 可以手動抄寫顯示的密鑰 */
    }
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-start gap-5">
      <div className="mfa-qr">
        {qr && <img src={qr} alt={t('mfa.setup.qrAlt')} width="168" height="168" />}
      </div>
      <div className="min-w-0 text-sm text-text-secondary leading-relaxed">
        <p className="text-pretty">{t('mfa.setup.apps')}</p>
        <p className="mt-3">{t('mfa.setup.manual')}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <code className="mfa-key">{groupKey(setup.secret)}</code>
          <button type="button" onClick={copyKey} className="inline-flex items-center min-h-11 sm:min-h-0 text-primary text-sm hover:underline underline-offset-4">
            {copied ? t('mfa.setup.copied') : t('mfa.setup.copyKey')}
          </button>
        </p>
      </div>
    </div>
  )
}

/**
 * 綁定驗證器：開始 → 掃描並輸入第一組驗證碼。啟用後把復原碼交給 onEnabled，
 * 由呼叫端顯示復原碼便條並更新狀態。
 * 按「開始」才向伺服器要新密鑰，避免畫面重繪就產生新的待確認密鑰。
 */
export default function MfaSetup({ onEnabled, autoStart = false }) {
  const { t } = useTranslation()
  const [setup, setSetup] = useState(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const start = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setSetup((await api.post('/auth/mfa/setup')).data)
    } catch (err) {
      setError(errDetail(err, t('mfa.setup.startFailed')))
    } finally {
      setBusy(false)
    }
  }, [t])

  // StrictMode 會重跑 effect，用 ref 確保只要一次密鑰。
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!autoStart || autoStarted.current) return
    autoStarted.current = true
    start()
  }, [autoStart, start])

  // 打滿 6 碼會自動送出；同一時間按下按鈕不要再送一次。
  const busyRef = useRef(false)
  const enableWith = async (value) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const res = await api.post('/auth/mfa/enable', { code: value.replace(/\s/g, '') })
      onEnabled(res.data.recovery_codes)
    } catch (err) {
      setCode('')
      setError(err?.response?.status === 400 ? t('mfa.invalidApp') : errDetail(err, t('mfa.setup.enableFailed')))
      busyRef.current = false
      setBusy(false)
    }
  }

  const enable = (e) => {
    e.preventDefault()
    enableWith(code)
  }

  const cancel = () => {
    setSetup(null)
    setCode('')
    setError('')
  }

  if (!setup) {
    return (
      <div className="space-y-3">
        {error && <MfaAlert>{error}</MfaAlert>}
        <button type="button" onClick={start} disabled={busy} className="btn-primary">
          {t('mfa.setup.start')}
        </button>
      </div>
    )
  }

  return (
    <ol className="mfa-steps">
      <Step number="1" title={t('mfa.setup.scanTitle')}>
        <ScanStep setup={setup} />
      </Step>
      <Step number="2" title={t('mfa.setup.codeTitle')}>
        <form onSubmit={enable} className="space-y-3 max-w-xs">
          {error && <MfaAlert>{error}</MfaAlert>}
          <div>
            <label htmlFor="mfa-setup-code" className="block text-[13px] font-medium text-text-secondary mb-1.5">
              {t('mfa.setup.codeLabel')}
            </label>
            <AppCodeInput
              id="mfa-setup-code"
              value={code}
              onChange={setCode}
              onComplete={enableWith}
              invalid={!!error}
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className="btn-primary">{t('mfa.setup.enable')}</button>
            {/* 自動開始的頁面只有綁定這件事可做，取消沒有地方可回 */}
            {!autoStart && <button type="button" onClick={cancel} className="btn-quiet">{t('mfa.cancel')}</button>}
          </div>
        </form>
      </Step>
      <Step number="3" title={t('mfa.setup.saveTitle')}>
        <p className="text-sm text-text-secondary leading-relaxed">{t('mfa.setup.saveHint')}</p>
      </Step>
    </ol>
  )
}
