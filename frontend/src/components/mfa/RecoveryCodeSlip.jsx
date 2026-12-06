import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import useSettings from '../../store/useSettings'

function downloadText(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// 復原碼只在產生當下顯示一次，所以要使用者勾選「已保存」才能關掉。
export default function RecoveryCodeSlip({ codes, username, onDone }) {
  const { t } = useTranslation()
  const siteName = useSettings((s) => s.site_name)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const titleId = useId()

  const asText = () => [
    t('mfa.slip.fileHeading', { site: siteName, username }),
    '',
    ...codes,
    '',
    t('mfa.slip.fileFooter'),
    '',
  ].join('\n')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText())
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* 瀏覽器不給剪貼簿權限時，使用者仍可下載或手抄 */
    }
  }

  const download = () => {
    const safeSite = siteName.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'wiki'
    downloadText(`${safeSite}-recovery-codes.txt`, asText())
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby={titleId} className="mfa-slip">
        <span className="login-tape mfa-slip-tape" aria-hidden="true" />
        <span className="mfa-slip-stamp">{t('mfa.slip.stamp')}</span>
        <h3 id={titleId} className="font-display text-[1.75rem] leading-tight text-text">{t('mfa.slip.title')}</h3>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary max-w-[46ch]">{t('mfa.slip.intro')}</p>
        <ul className="mfa-slip-codes">
          {codes.map((code) => <li key={code}>{code}</li>)}
        </ul>
      </section>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="btn-quiet">
          {copied ? t('mfa.slip.copied') : t('mfa.slip.copy')}
        </button>
        <button type="button" onClick={download} className="btn-quiet">{t('mfa.slip.download')}</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-hairline">
        <label className="flex items-start gap-2.5 text-sm text-text cursor-pointer">
          <input
            type="checkbox"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
          />
          {t('mfa.slip.saved')}
        </label>
        <button type="button" disabled={!saved} onClick={onDone} className="btn-primary">
          {t('mfa.slip.done')}
        </button>
      </div>
    </div>
  )
}
