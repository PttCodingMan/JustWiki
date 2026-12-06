import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import useAuth from '../store/useAuth'
import useSettings from '../store/useSettings'
import AppFooter from '../components/AppFooter'
import LoginNote from '../components/LoginNote'
import MfaSetup from '../components/mfa/MfaSetup'
import RecoveryCodeSlip from '../components/mfa/RecoveryCodeSlip'

// 站台強制使用 MFA、但使用者還沒綁定時，不論網址都只顯示這一頁；
// 其他 API 這時都會回 403，所以不渲染一般版面。
export default function MfaEnrollment() {
  const { t } = useTranslation()
  const { user, checkAuth, logout } = useAuth()
  const siteName = useSettings((s) => s.site_name)
  const loginTitle = useSettings((s) => s.login_title)
  const loginSubtitle = useSettings((s) => s.login_subtitle)
  const [codes, setCodes] = useState(null)

  return (
    <div className="min-h-screen grid lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] bg-bg">
      <section className="paper spread-left relative hidden lg:flex flex-col justify-center p-12 xl:p-16">
        <LoginNote title={loginTitle} subtitle={loginSubtitle} />
      </section>

      <section className="spread-right relative flex flex-col px-6 py-12 sm:px-12 lg:py-16 bg-surface">
        <div className="w-full max-w-[36rem] mx-auto lg:my-auto">
          <h1 className="font-display text-[2rem] sm:text-[2.25rem] leading-tight text-text">{t('mfa.enroll.title')}</h1>
          <p className="mt-3 mb-8 text-[15px] leading-relaxed text-text-secondary max-w-[52ch] text-pretty">
            {t('mfa.enroll.intro', { site: siteName })}
          </p>
          {codes
            ? <RecoveryCodeSlip codes={codes} username={user.username} onDone={checkAuth} />
            : <MfaSetup onEnabled={setCodes} autoStart />}
          <div className="mt-10 pt-5 border-t border-hairline text-sm text-text-secondary flex flex-wrap items-center justify-between gap-3">
            <span>{user.username}</span>
            <button type="button" onClick={logout} className="hover:text-text hover:underline underline-offset-4">
              {t('mfa.enroll.logout')}
            </button>
          </div>
        </div>
        <AppFooter className="mt-12" />
      </section>
    </div>
  )
}
