import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import Layout from './Layout'
import api from '../../api/client'
import useAuth from '../../store/useAuth'
import usePages from '../../store/usePages'
import useBookmarks from '../../store/useBookmarks'
import useNotifications from '../../store/useNotifications'
import useSettings from '../../store/useSettings'
import useUnsavedWarning from '../../hooks/useUnsavedWarning'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

// The sidebar has its own tests; keep the layout tests focused on the shell.
vi.mock('./Sidebar', () => ({ default: () => <aside data-testid="sidebar" /> }))

function Location() {
  return <div data-testid="loc">{useLocation().pathname}</div>
}

function Dirty() {
  useUnsavedWarning(true, 'Discard edits?')
  return null
}

function renderLayout({ dirty = false } = {}) {
  return render(
    <MemoryRouter initialEntries={['/page/abc']}>
      <Layout>
        <p>child content</p>
        {dirty && <Dirty />}
      </Layout>
      <Location />
    </MemoryRouter>,
  )
}

describe('Layout', () => {
  let fetchTree, fetchBookmarks, fetchNotifications, logout

  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    fetchTree = vi.fn()
    fetchBookmarks = vi.fn()
    fetchNotifications = vi.fn()
    logout = vi.fn(() => Promise.resolve())
    usePages.setState({ fetchTree })
    useBookmarks.setState({ fetchBookmarks })
    useNotifications.setState({ fetchNotifications, items: [], unreadCount: 0 })
    useSettings.setState({ site_name: 'TeamWiki' })
    useAuth.setState({ user: { id: 1, username: 'jdoe', display_name: 'Jane Doe', role: 'editor' }, logout })
    api.get.mockResolvedValue({ data: { results: [], items: [] } })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders the shell, site name, children and loads personal data', () => {
    renderLayout()
    expect(screen.getByText('child content')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'TeamWiki' })).toHaveAttribute('href', '/')
    expect(screen.getByTestId('sidebar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New page (Ctrl+N)' })).toBeInTheDocument()
    expect(fetchTree).toHaveBeenCalled()
    expect(fetchBookmarks).toHaveBeenCalled()
    expect(fetchNotifications).toHaveBeenCalled()
  })

  it('polls notifications every minute and stops on unmount', () => {
    vi.useFakeTimers()
    const { unmount } = renderLayout()
    expect(fetchNotifications).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(60000) })
    expect(fetchNotifications).toHaveBeenCalledTimes(2)
    unmount()
    act(() => { vi.advanceTimersByTime(120000) })
    expect(fetchNotifications).toHaveBeenCalledTimes(2)
  })

  // 換頁時頁面那一層會重新掛上、重播淡入；同一頁在檢視和編輯之間切換時要沿用同一層，畫面才不會暗一下
  describe('page fade-in', () => {
    function Go({ to }) {
      const navigate = useNavigate()
      return <button type="button" onClick={() => navigate(to)}>go {to}</button>
    }

    function renderAt(path, targets) {
      return render(
        <MemoryRouter initialEntries={[path]}>
          <Layout>
            <p>child content</p>
          </Layout>
          {targets.map((to) => <Go key={to} to={to} />)}
        </MemoryRouter>,
      )
    }

    const fadingLayer = () => screen.getByText('child content').closest('.animate-fade')

    it('does not replay when a page switches between viewing and editing', () => {
      renderAt('/page/abc', ['/page/abc/edit', '/page/abc'])
      const layer = fadingLayer()
      fireEvent.click(screen.getByText('go /page/abc/edit'))
      expect(fadingLayer()).toBe(layer)
      fireEvent.click(screen.getByText('go /page/abc'))
      expect(fadingLayer()).toBe(layer)
    })

    it('plays again when going to another page', () => {
      renderAt('/page/abc', ['/page/xyz', '/page/abc/versions'])
      const layer = fadingLayer()
      fireEvent.click(screen.getByText('go /page/xyz'))
      const next = fadingLayer()
      expect(next).not.toBe(layer)
      fireEvent.click(screen.getByText('go /page/abc/versions'))
      expect(fadingLayer()).not.toBe(next)
    })
  })

  it('gives guests a sign-in button and skips personal endpoints', () => {
    useAuth.setState({ user: { id: null, role: 'viewer', anonymous: true } })
    renderLayout()
    expect(fetchTree).toHaveBeenCalled()
    expect(fetchBookmarks).not.toHaveBeenCalled()
    expect(fetchNotifications).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Notifications' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'New page (Ctrl+N)' })).toBeNull()
    expect(screen.queryByRole('button', { name: /jdoe/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByTestId('loc')).toHaveTextContent('/login')
  })

  it('toggles the sidebar and closes it from the mobile overlay', () => {
    const { container } = renderLayout()
    const toggle = screen.getByRole('button', { name: 'Toggle sidebar' })
    const wrapper = screen.getByTestId('sidebar').parentElement
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(wrapper.style.width).toBe('var(--sidebar-width)')
    fireEvent.click(container.querySelector('.bg-black\\/30'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(wrapper.style.width).toBe('0px')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens the search modal from the command bar, the icon and Ctrl+K', () => {
    renderLayout()
    const [commandBar, icon] = screen.getAllByTitle('Search (Ctrl+K)')
    fireEvent.click(commandBar)
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search pages...' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull()
    fireEvent.click(icon)
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search pages...' }), { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
  })

  it('navigates to the new-page editor', () => {
    renderLayout()
    fireEvent.click(screen.getByRole('button', { name: 'New page (Ctrl+N)' }))
    expect(screen.getByTestId('loc')).toHaveTextContent('/new')
  })

  it('asks before leaving unsaved edits for a new page', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderLayout({ dirty: true })
    fireEvent.click(screen.getByRole('button', { name: 'New page (Ctrl+N)' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Discard edits?')))
    expect(screen.getByTestId('loc')).toHaveTextContent('/page/abc')
  })

  describe('user menu', () => {
    // The initial is aria-hidden; the trigger is named by its username title.
    const avatar = () => document.querySelector('[aria-haspopup="menu"]')

    it('shows name, handle and role, and links to the profile', () => {
      renderLayout()
      expect(screen.getByRole('button', { name: 'jdoe' })).toBe(avatar())
      expect(avatar()).toHaveTextContent('J')
      fireEvent.click(avatar())
      const menu = screen.getByRole('menu')
      expect(menu).toHaveTextContent('Jane Doe')
      expect(menu).toHaveTextContent('@jdoe')
      expect(menu).toHaveTextContent('editor')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
      expect(screen.getByTestId('loc')).toHaveTextContent('/profile')
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it('omits the handle when it equals the display name and uses "?" for blank names', () => {
      useAuth.setState({ user: { id: 2, username: 'solo', role: null }, logout })
      const { unmount } = renderLayout()
      expect(avatar()).toHaveTextContent('S')
      fireEvent.click(avatar())
      expect(screen.getByRole('menu')).not.toHaveTextContent('@solo')
      unmount()
      useAuth.setState({ user: { id: 3, username: '', display_name: '  ', role: 'viewer' }, logout })
      renderLayout()
      expect(avatar()).toHaveTextContent('?')
    })

    it('closes on Escape and outside click', () => {
      renderLayout()
      fireEvent.click(avatar())
      fireEvent.keyDown(document, { key: 'Tab' })
      expect(screen.getByRole('menu')).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('menu')).toBeNull()
      fireEvent.click(avatar())
      fireEvent.mouseDown(screen.getByRole('menu'))
      expect(screen.getByRole('menu')).toBeInTheDocument()
      fireEvent.mouseDown(screen.getByText('child content'))
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it('logs out and redirects to login', async () => {
      renderLayout()
      fireEvent.click(avatar())
      fireEvent.click(screen.getByRole('menuitem', { name: 'Logout' }))
      expect(screen.queryByRole('menu')).toBeNull()
      await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/login'))
      expect(logout).toHaveBeenCalled()
    })

    it('does not log out when unsaved edits are kept', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false)
      renderLayout({ dirty: true })
      fireEvent.click(avatar())
      fireEvent.click(screen.getByRole('menuitem', { name: 'Logout' }))
      expect(logout).not.toHaveBeenCalled()
      expect(screen.getByTestId('loc')).toHaveTextContent('/page/abc')
    })
  })
})
