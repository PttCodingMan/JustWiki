import axios from 'axios'
import { isGuestMode } from '../lib/authState'
import { IS_DEMO, demoAdapter } from '../lib/demoApi'

const MFA_ENROLLMENT_REQUIRED = 'MFA enrollment required'

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  // The static demo build answers from pre-rendered JSON instead of a server.
  ...(IS_DEMO ? { adapter: demoAdapter } : {}),
})

// Redirect to login on 401 (auth is handled via httpOnly cookies).
// Exceptions:
// - /public/* routes are anonymous by design (legacy public viewer path).
// - /auth/me is the boot-time auth probe — useAuth handles the 401 itself;
//   redirecting here would break anonymous access to publicly-shared pages
//   that now live under the unified /page/:slug route.
// - Guest visitors (ANONYMOUS_READ mode) hit 401 on personal endpoints
//   like /auth/tokens or /bookmarks; redirecting them mid-render would
//   trap them in a login loop. useAuth flips lib/authState whenever the
//   user becomes (or stops being) a guest; we honour that here.
api.interceptors.response.use(
  (res) => res,
  (err) => {
    // 站台剛開啟強制 MFA 時，已登入但還沒綁定的 session 會收到這個 403；
    // 重新載入後 /auth/me 會帶出 mfa_enrollment_required，App 就只顯示綁定頁。
    if (err.response?.status === 403 && err.response.data?.detail === MFA_ENROLLMENT_REQUIRED) {
      window.location.reload()
    }
    if (err.response?.status === 401) {
      const path = window.location.pathname
      const isAuthMe = err.config?.url === '/auth/me'
      if (
        !isGuestMode()
        && path !== '/login'
        && !path.startsWith('/public/')
        && !isAuthMe
      ) {
        // Preserve the current URL so login can bounce the user back.
        // Without this, a session that expires mid-read silently drops
        // the user on the home page after signing in again.
        const back = window.location.pathname + window.location.search
        window.location.href = `/login?redirect=${encodeURIComponent(back)}`
      }
    }
    return Promise.reject(err)
  }
)

export default api
