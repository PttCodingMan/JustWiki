import { Routes, Route, Navigate, Outlet, useLocation, useParams } from 'react-router-dom'
import { lazy, Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import useAuth from './store/useAuth'
import useTheme from './store/useTheme'
import useSettings from './store/useSettings'
import useHomeSlug from './hooks/useHomeSlug'
import Layout from './components/Layout/Layout'
import ConfirmHost from './components/ConfirmHost'
import Login from './pages/Login'
import Home from './pages/Home'
import PageView from './pages/PageView'
import SearchResults from './pages/SearchResults'
import Activity from './pages/Activity'
import PageVersions from './pages/PageVersions'
// GraphView pulls in react-force-graph-2d (~140 KB min / ~45 KB gzip).
// Lazy-load it so the bundle only downloads when /graph is visited.
const GraphView = lazy(() => import('./pages/GraphView'))
// The admin page and its sections in components/admin/ are large (~50 KB)
// and only usable by admins; lazy-load so viewers and editors never pull
// them down.
const Admin = lazy(() => import('./pages/Admin'))
// Only wikis with the built-in Q&A configured ever show the Ask page.
const Ask = lazy(() => import('./pages/Ask'))
import { loadNewPage, loadPageEdit } from './lib/editorEntry'
const PageEdit = lazy(loadPageEdit)
const NewPage = lazy(loadNewPage)
import Dashboard from './pages/Dashboard'
import Profile from './pages/Profile'
import UserProfile from './pages/UserProfile'
import Trash from './pages/Trash'
import Reviews from './pages/Reviews'
import PublicPageView from './pages/PublicPageView'
import PageOrPublicView from './pages/PageOrPublicView'
import Unsubscribe from './pages/Unsubscribe'
import SetupPassword from './pages/SetupPassword'
import MfaEnrollment from './pages/MfaEnrollment'
import { IS_STATIC } from './lib/staticSite'

// Routes a guest (ANONYMOUS_READ visitor without a real session) is not
// allowed on. The matchers cover the path prefixes in the route table that
// imply a write/admin/personal action; everything else (page view, search,
// graph, activity) is open to guests.
const GUEST_BLOCKED_ROUTES = [
  /^\/new$/,
  /^\/admin/,
  /^\/dashboard$/,
  /^\/trash$/,
  /^\/reviews$/,
  /^\/profile$/,
  /^\/u\//,
  /^\/page\/[^/]+\/(edit|versions)$/,
]

// 頁面 slug 只會是英數字（backend/app/services/page_slug.py）。路由參數是解碼過的，
// 各頁面又把 slug 直接接進 API 路徑，%23、%3F、%2F 解碼後會把請求導向別支 API，
// 例如編輯頁清草稿變成 DELETE /api/pages/<slug>，所以在進頁面前就擋掉。
const PAGE_SLUG_RE = /^[A-Za-z0-9]+$/

function PageSlugRoute() {
  const { slug } = useParams()
  return PAGE_SLUG_RE.test(slug) ? <Outlet /> : <Navigate to="/" replace />
}

/**
 * Layout-route element that gates every in-app route. The tree split:
 *   loading               → placeholder
 *   authenticated user    → <Layout><Outlet /></Layout>  (Layout persists across child navigation)
 *   guest user (ANONYMOUS_READ on)
 *     ↳ on a write/admin route → redirect to /login
 *     ↳ otherwise              → <Layout><Outlet /></Layout> with guest-mode UI
 *   anonymous + /page/:slug → <Outlet /> (bare — PageOrPublicView renders its own chrome)
 *   anonymous, anything else → <Navigate to="/login?redirect=..."/>
 *
 * Keeping Layout inside the element (not inside each child) is what lets
 * logged-in users navigate between pages without the sidebar, tree, and
 * notification bell unmounting and refetching.
 */
function AuthGate() {
  const { t } = useTranslation()
  const { user, loading } = useAuth()
  const location = useLocation()
  const homeSlug = useHomeSlug()
  const settingsLoaded = useSettings((s) => s.loaded)

  if (loading || !settingsLoaded) {
    return <div className="flex items-center justify-center h-screen">{t('common.loading')}</div>
  }

  if (user) {
    if (user.mfa_enrollment_required) {
      return <MfaEnrollment />
    }
    if (user.anonymous && GUEST_BLOCKED_ROUTES.some((re) => re.test(location.pathname))) {
      const back = location.pathname + location.search
      return <Navigate to={`/login?redirect=${encodeURIComponent(back)}`} replace />
    }
    return (
      <Layout>
        {/* 編輯頁要下載編輯器才能顯示。這個邊界在檢視頁時就已經掛著，換到編輯頁屬於路由的
            transition，React 會留著原本的頁面直到下載完，不會整頁換成「載入中」 */}
        <Suspense fallback={<div className="text-text-secondary">{t('common.loading')}</div>}>
          <Outlet />
        </Suspense>
      </Layout>
    )
  }

  // Anonymous visitors are only allowed on the unified page view itself,
  // not on /edit or /versions. PageOrPublicView handles the public fetch
  // and a login-redirect fallback when the page isn't public.
  const isPageRoute = /^\/page\/[^/]+$/.test(location.pathname)
  // When the admin has pinned a homepage slug, allow `/` through anonymously
  // so the Home component can <Navigate> to /page/{slug}; that route renders
  // PublicPageView for public pages and falls back to /login otherwise.
  const isRootWithHome = location.pathname === '/' && homeSlug
  if (isPageRoute || isRootWithHome) {
    return <Outlet />
  }

  const back = location.pathname + location.search
  return <Navigate to={`/login?redirect=${encodeURIComponent(back)}`} replace />
}

/**
 * Role-gated route. Rendered inside <AuthGate> so the user is guaranteed
 * to be authenticated; this layer additionally checks role before the
 * child renders. Guarding at the route boundary (instead of in the page
 * component) means the lazy chunk for the gated page doesn't even
 * download for users who can't use it, and any top-of-file fetch added
 * later can't fire a 401 before the role check.
 */
function RoleRoute({ role }) {
  const { user } = useAuth()
  if (!user || user.role !== role) {
    return <Navigate to="/" replace />
  }
  return <Outlet />
}

export default function App() {
  const { t } = useTranslation()
  const { checkAuth } = useAuth()
  const user = useAuth((s) => s.user)
  const canEdit = Boolean(user && !user.anonymous && user.role !== 'viewer')
  const initTheme = useTheme((s) => s.init)
  const fetchSettings = useSettings((s) => s.fetch)
  const siteName = useSettings((s) => s.site_name)

  useEffect(() => {
    checkAuth()
    initTheme()
    fetchSettings()
  }, [checkAuth, initTheme, fetchSettings])

  // 編輯器拆出首次載入後，第一次按編輯得等下載；能編輯的人在瀏覽器閒置時先抓好，按下去就直接開
  useEffect(() => {
    if (!canEdit) return
    const schedule = window.requestIdleCallback ?? setTimeout
    const cancel = window.cancelIdleCallback ?? clearTimeout
    const id = schedule(() => {
      loadPageEdit()
      loadNewPage()
    })
    return () => cancel(id)
  }, [canEdit])

  // Drive the browser tab title from settings so per-page useEffects can
  // append "- {site_name}" without re-reading state from individual pages.
  useEffect(() => {
    document.title = siteName
  }, [siteName])

  return (
    <>
      <Routes>
        {/* The static demo has no sign-in, so login redirects land on the home page. */}
        <Route path="/login" element={IS_STATIC ? <Navigate to="/" replace /> : <Login />} />
        {/* Legacy alias — existing copied links still work. */}
        <Route element={<PageSlugRoute />}>
          <Route path="/public/page/:slug" element={<PublicPageView />} />
        </Route>
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        <Route path="/setup-password" element={<SetupPassword />} />

        <Route element={<AuthGate />}>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={
              <Suspense fallback={<div className="text-text-secondary">{t('common.loading')}</div>}>
                <NewPage />
              </Suspense>
            } />
          <Route path="/search" element={<SearchResults />} />
          <Route path="/ask" element={<Ask />} />
          <Route path="/activity" element={<Activity />} />
          <Route
            path="/graph"
            element={
              <Suspense fallback={<div className="text-text-secondary">{t('common.loadingGraph')}</div>}>
                <GraphView />
              </Suspense>
            }
          />
          <Route element={<RoleRoute role="admin" />}>
            <Route
              path="/admin"
              element={
                <Suspense fallback={<div className="text-text-secondary">{t('common.loadingAdmin')}</div>}>
                  <Admin />
                </Suspense>
              }
            />
            <Route path="/dashboard" element={<Dashboard />} />
          </Route>
          <Route path="/profile" element={<Profile />} />
          <Route path="/u/:username" element={<UserProfile />} />
          <Route path="/trash" element={<Trash />} />
          <Route path="/reviews" element={<Reviews />} />
          <Route element={<PageSlugRoute />}>
            <Route path="/page/:slug" element={<PageOrPublicView />} />
            <Route path="/page/:slug/edit" element={<PageEdit />} />
            <Route path="/page/:slug/versions" element={<PageVersions />} />
          </Route>
        </Route>
      </Routes>
      <ConfirmHost />
    </>
  )
}
