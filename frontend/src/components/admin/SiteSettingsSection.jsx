import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import useSettings from '../../store/useSettings'
import useAsk from '../../store/useAsk'
import { Card, Field } from '../ui'
import { INPUT, BTN, errDetail } from '../../lib/ui'
import { SUPPORTED_LANGUAGES } from '../../i18n'

const SITE_KEYS = [
  'site_name', 'login_title', 'login_subtitle', 'home_page_slug', 'footer_text',
  'session_days', 'session_auto_renew', 'max_upload_mb', 'password_min_length', 'mfa_enforcement',
  'ask_allow_guests', 'default_language',
]
const MFA_ENFORCEMENT_LEVELS = ['off', 'admins', 'all']

export default function SiteSettingsSection() {
  const { t } = useTranslation()
  const current = useSettings(useShallow((s) => Object.fromEntries(SITE_KEYS.map((k) => [k, s[k]]))))
  const updateSettings = useSettings((s) => s.update)
  // Only a wiki with the built-in Q&A configured has anything to allow.
  const askConfigured = useAsk((s) => s.status.enabled)
  const [form, setForm] = useState(current)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => { setForm(current) }, [current])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      // A wiki without the built-in Q&A sends what it always sent.
      const { ask_allow_guests: askAllowGuests, ...rest } = form
      await updateSettings({
        ...rest,
        ...(askConfigured ? { ask_allow_guests: askAllowGuests } : {}),
        session_days: Number(form.session_days),
        max_upload_mb: Number(form.max_upload_mb),
        password_min_length: Number(form.password_min_length),
      })
      setMessage({ type: 'success', text: t('admin.site.saveSuccess') })
    } catch (err) {
      setMessage({ type: 'error', text: errDetail(err, t('admin.site.saveFailed')) })
    } finally {
      setSaving(false)
    }
  }

  const input = (key, props) => (
    <input
      type="text"
      value={form[key]}
      onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
      className={`${props.type === 'number' ? 'w-32' : 'w-full'} ${INPUT}`}
      {...props}
    />
  )
  const number = (key, min, max) => input(key, { type: 'number', min, max, required: true })

  return (
    <Card title={t('admin.site.title')} intro={t('admin.site.intro')}>
      <form onSubmit={handleSave} className="space-y-4">
        <Field label={t('admin.site.siteName')} hint={t('admin.site.siteNameHint')}>
          {input('site_name', { placeholder: t('admin.site.siteNamePlaceholder'), maxLength: 80 })}
        </Field>
        <Field
          label={t('admin.site.homeSlug')}
          hint={<>{t('admin.site.homeSlugHintBefore')} <code>/</code> {t('admin.site.homeSlugHintAfter')}</>}
        >
          {input('home_page_slug', { placeholder: t('admin.site.homeSlugPlaceholder'), maxLength: 200 })}
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={t('admin.site.loginTitle')}>
            {input('login_title', { placeholder: t('admin.site.siteNamePlaceholder'), maxLength: 80 })}
          </Field>
          <Field label={t('admin.site.loginSubtitle')}>
            {input('login_subtitle', { placeholder: t('admin.site.loginSubtitlePlaceholder'), maxLength: 200 })}
          </Field>
        </div>
        <Field label={t('admin.site.footer')} hint={t('admin.site.footerHint')}>
          {input('footer_text', { placeholder: t('admin.site.footerPlaceholder'), maxLength: 200 })}
        </Field>
        <div>
          <label htmlFor="site-default-language" className="block text-sm font-medium text-text mb-1">
            {t('admin.site.defaultLanguage')}
          </label>
          <select
            id="site-default-language"
            value={form.default_language}
            onChange={(e) => setForm((prev) => ({ ...prev, default_language: e.target.value }))}
            className={INPUT}
          >
            <option value="">{t('admin.site.defaultLanguageBrowser')}</option>
            {SUPPORTED_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
          <p className="text-xs text-text-secondary mt-1">{t('admin.site.defaultLanguageHint')}</p>
        </div>
        <div className="pt-4 border-t border-hairline space-y-4">
          <h3 className="text-sm font-semibold text-text">{t('admin.site.accessHeading')}</h3>
          <Field label={t('admin.site.sessionDays')} hint={t('admin.site.sessionDaysHint')}>
            {number('session_days', 1, 365)}
          </Field>
          <div>
            <label className="flex items-center gap-2 text-sm font-medium text-text">
              <input
                type="checkbox"
                checked={form.session_auto_renew}
                onChange={(e) => setForm((prev) => ({ ...prev, session_auto_renew: e.target.checked }))}
              />
              {t('admin.site.sessionAutoRenew')}
            </label>
            <p className="text-xs text-text-secondary mt-1">{t('admin.site.sessionAutoRenewHint')}</p>
          </div>
          <Field label={t('admin.site.maxUploadMb')} hint={t('admin.site.maxUploadMbHint')}>
            {number('max_upload_mb', 1, 100)}
          </Field>
          <Field label={t('admin.site.passwordMinLength')} hint={t('admin.site.passwordMinLengthHint')}>
            {number('password_min_length', 8, 128)}
          </Field>
          <div>
            <label htmlFor="site-mfa-enforcement" className="block text-sm font-medium text-text mb-1">
              {t('admin.site.mfaEnforcement')}
            </label>
            <select
              id="site-mfa-enforcement"
              value={form.mfa_enforcement}
              onChange={(e) => setForm((prev) => ({ ...prev, mfa_enforcement: e.target.value }))}
              className={INPUT}
            >
              {MFA_ENFORCEMENT_LEVELS.map((level) => (
                <option key={level} value={level}>{t(`admin.site.mfaEnforcementOption.${level}`)}</option>
              ))}
            </select>
            <p className="text-xs text-text-secondary mt-1">{t('admin.site.mfaEnforcementHint')}</p>
          </div>
          {askConfigured && (
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-text">
                <input
                  type="checkbox"
                  checked={form.ask_allow_guests}
                  onChange={(e) => setForm((prev) => ({ ...prev, ask_allow_guests: e.target.checked }))}
                />
                {t('admin.site.askAllowGuests')}
              </label>
              <p className="text-xs text-text-secondary mt-1">{t('admin.site.askAllowGuestsHint')}</p>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving} className={BTN}>
            {saving ? t('admin.site.saving') : t('admin.site.save')}
          </button>
          {message && (
            <span className={message.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-red-600'}>
              {message.text}
            </span>
          )}
        </div>
      </form>
    </Card>
  )
}
