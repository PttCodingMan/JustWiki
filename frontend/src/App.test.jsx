import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useParams } from 'react-router-dom'

const auth = { user: null, loading: false, checkAuth: vi.fn() }
const theme = { init: vi.fn() }
const settings = { loaded: true, home_page_slug: '', welcome_page_slugs: {}, site_name: 'Team Wiki', fetch: vi.fn() }

vi.mock('./store/useAuth', () => ({ default: (sel) => (sel ? sel(auth) : auth) }))
vi.mock('./store/useTheme', () => ({ default: (sel) => (sel ? sel(theme) : theme) }))
vi.mock('./store/useSettings', () => ({ default: (sel) => (sel ? sel(settings) : settings) }))

// Every page is replaced by a marker so the tests only exercise routing and
// the auth/role gates in App.jsx.
function stub(name) {
  return {
    default: function Stub() {
      const params = useParams()
      const suffix = params.slug ? `:${params.slug}` : params.username ? `:${params.username}` : ''
      return <div data-testid="screen">{name + suffix}</div>
    },
  }
}
vi.mock('./components/Layout/Layout', () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('./pages/Login', () => stub('Login'))
vi.mock('./pages/Home', () => stub('Home'))
vi.mock('./pages/PageView', () => stub('PageView'))
vi.mock('./pages/PageEdit', () => stub('PageEdit'))
vi.mock('./pages/NewPage', () => stub('NewPage'))
vi.mock('./pages/SearchResults', () => stub('SearchResults'))
vi.mock('./pages/Activity', () => stub('Activity'))
vi.mock('./pages/PageVersions', () => stub('PageVersions'))
vi.mock('./pages/GraphView', () => stub('GraphView'))
vi.mock('./pages/Admin', () => stub('Admin'))
vi.mock('./pages/Dashboard', () => stub('Dashboard'))
vi.mock('./pages/Profile', () => stub('Profile'))
vi.mock('./pages/UserProfile', () => stub('UserProfile'))
vi.mock('./pages/Trash', () => stub('Trash'))
vi.mock('./pages/Reviews', () => stub('Reviews'))
vi.mock('./pages/PublicPageView', () => stub('PublicPageView'))
vi.mock('./pages/PageOrPublicView', () => stub('PageOrPublicView'))
vi.mock('./pages/Unsubscribe', () => stub('Unsubscribe'))
vi.mock('./pages/MfaEnrollment', () => stub('MfaEnrollment'))

import App from './App'

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
      <Where />
    </MemoryRouter>,
  )
}

const editor = { id: 1, role: 'editor' }
const admin = { id: 2, role: 'admin' }
const guest = { id: 0, role: 'viewer', anonymous: true }

beforeEach(() => {
  Object.assign(auth, { user: null, loading: false })
  Object.assign(settings, { loaded: true, home_page_slug: '', welcome_page_slugs: {}, site_name: 'Team Wiki' })
  auth.checkAuth.mockClear()
  theme.init.mockClear()
  settings.fetch.mockClear()
})

describe('App boot', () => {
  it('checks the session, applies the theme, loads settings and sets the tab title', () => {
    renderAt('/login')
    expect(auth.checkAuth).toHaveBeenCalled()
    expect(theme.init).toHaveBeenCalled()
    expect(settings.fetch).toHaveBeenCalled()
    expect(document.title).toBe('Team Wiki')
  })

  it.each([
    ['session', { loading: true }, {}],
    ['settings', {}, { loaded: false }],
  ])('shows a loading screen until the %s is known', (_, authState, settingsState) => {
    Object.assign(auth, { user: editor }, authState)
    Object.assign(settings, settingsState)
    renderAt('/')
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(screen.queryByTestId('screen')).not.toBeInTheDocument()
  })
})

describe('App routes for signed-in users', () => {
  beforeEach(() => {
    auth.user = editor
  })

  it.each([
    ['/', 'Home'],
    ['/search?q=x', 'SearchResults'],
    ['/activity', 'Activity'],
    ['/profile', 'Profile'],
    ['/u/alice', 'UserProfile:alice'],
    ['/trash', 'Trash'],
    ['/reviews', 'Reviews'],
    ['/page/abc', 'PageOrPublicView:abc'],
    ['/page/abc/versions', 'PageVersions:abc'],
  ])('renders %s inside the layout', (url, name) => {
    renderAt(url)
    expect(screen.getByTestId('layout')).toContainElement(screen.getByTestId('screen'))
    expect(screen.getByTestId('screen')).toHaveTextContent(name)
  })

  it.each([
    ['/new', 'NewPage'],
    ['/page/abc/edit', 'PageEdit:abc'],
  ])('lazy-loads %s inside the layout', async (url, name) => {
    renderAt(url)
    expect(await screen.findByText(name)).toBeInTheDocument()
    expect(screen.getByTestId('layout')).toContainElement(screen.getByTestId('screen'))
  })

  // 路由參數已經解碼，這些 slug 接進 /api/pages/<slug>/… 會變成別支 API 的路徑
  it.each([
    '/page/abc%23',
    '/page/abc%23/edit',
    '/page/abc%3F/edit',
    '/page/abc%2F..%2Fx/edit',
    '/page/abc%23/versions',
  ])('sends a malformed page slug in %s home instead of opening the page', (url) => {
    auth.user = admin
    renderAt(url)
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
    expect(screen.getByTestId('screen')).toHaveTextContent('Home')
  })

  it('lazy-loads the graph view', async () => {
    renderAt('/graph')
    expect(await screen.findByText('GraphView')).toBeInTheDocument()
  })

  it.each(['/admin', '/dashboard'])('sends non-admins away from %s', (url) => {
    renderAt(url)
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
    expect(screen.getByTestId('screen')).toHaveTextContent('Home')
  })

  it('lets admins into the admin pages', async () => {
    auth.user = admin
    const { unmount } = renderAt('/admin')
    expect(await screen.findByText('Admin')).toBeInTheDocument()
    unmount()
    renderAt('/dashboard')
    expect(screen.getByTestId('screen')).toHaveTextContent('Dashboard')
  })

  it('serves the digest unsubscribe page without signing in', () => {
    auth.user = null
    renderAt('/unsubscribe?token=abc')
    expect(screen.getByTestId('screen')).toHaveTextContent('Unsubscribe')
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument()
  })

  it('serves the legacy public link outside the auth gate', () => {
    auth.user = null
    renderAt('/public/page/abc')
    expect(screen.getByTestId('screen')).toHaveTextContent('PublicPageView:abc')
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument()
  })

  it('does not open the legacy public link with a malformed slug', () => {
    auth.user = null
    renderAt('/public/page/abc%23')
    expect(screen.getByTestId('screen')).not.toHaveTextContent('PublicPageView')
  })
})

describe('App routes for guests (anonymous read)', () => {
  beforeEach(() => {
    auth.user = guest
  })

  it.each(['/', '/search?q=x', '/activity', '/page/abc'])('lets guests read %s', (url) => {
    renderAt(url)
    expect(screen.getByTestId('layout')).toBeInTheDocument()
  })

  it.each([
    ['/new', '/login?redirect=%2Fnew'],
    ['/trash', '/login?redirect=%2Ftrash'],
    ['/reviews', '/login?redirect=%2Freviews'],
    ['/profile', '/login?redirect=%2Fprofile'],
    ['/u/alice', '/login?redirect=%2Fu%2Falice'],
    ['/admin', '/login?redirect=%2Fadmin'],
    ['/dashboard', '/login?redirect=%2Fdashboard'],
    ['/page/abc/edit', '/login?redirect=%2Fpage%2Fabc%2Fedit'],
    ['/page/abc/versions?x=1', '/login?redirect=%2Fpage%2Fabc%2Fversions%3Fx%3D1'],
  ])('sends guests from %s to login', (url, target) => {
    renderAt(url)
    expect(screen.getByTestId('where')).toHaveTextContent(target)
    expect(screen.getByTestId('screen')).toHaveTextContent('Login')
  })
})

describe('App routes for anonymous visitors', () => {
  it('lets them open a single page without the app chrome', () => {
    renderAt('/page/abc')
    expect(screen.getByTestId('screen')).toHaveTextContent('PageOrPublicView:abc')
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument()
  })

  it('lets them reach / when a home page is pinned', () => {
    settings.home_page_slug = 'pinned01'
    renderAt('/')
    expect(screen.getByTestId('screen')).toHaveTextContent('Home')
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument()
  })

  it('lets them reach / when the letter is their home', () => {
    settings.welcome_page_slugs = { en: 'letterEn' }
    renderAt('/')
    expect(screen.getByTestId('screen')).toHaveTextContent('Home')
  })

  it.each([
    ['/', '/login?redirect=%2F'],
    ['/search?q=x', '/login?redirect=%2Fsearch%3Fq%3Dx'],
    ['/page/abc/edit', '/login?redirect=%2Fpage%2Fabc%2Fedit'],
  ])('sends them from %s to login', (url, target) => {
    renderAt(url)
    expect(screen.getByTestId('where')).toHaveTextContent(target)
    expect(screen.getByTestId('screen')).toHaveTextContent('Login')
  })
})

describe('required two-step verification', () => {
  it('shows only the setup screen until the user enrolls, whatever the route', () => {
    auth.user = { ...editor, mfa_enrollment_required: true }
    renderAt('/page/abc')
    expect(screen.getByTestId('screen')).toHaveTextContent('MfaEnrollment')
    expect(screen.queryByTestId('layout')).not.toBeInTheDocument()
  })

  it('renders the app normally once enrolled', () => {
    auth.user = { ...editor, mfa_enrollment_required: false }
    renderAt('/activity')
    expect(screen.getByTestId('layout')).toBeInTheDocument()
    expect(screen.getByTestId('screen')).toHaveTextContent('Activity')
  })
})
