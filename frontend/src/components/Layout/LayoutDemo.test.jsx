import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import i18n from '../../i18n'
import Layout from './Layout'
import useAuth from '../../store/useAuth'
import usePages from '../../store/usePages'
import useBookmarks from '../../store/useBookmarks'
import useNotifications from '../../store/useNotifications'

// The static demo build has no backend: no sign-in, no user menu.
vi.mock('../../lib/demoApi', () => ({ IS_DEMO: true, demoAdapter: vi.fn() }))
vi.mock('../../api/client', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: {} })) } }))
vi.mock('./Sidebar', () => ({ default: () => <aside /> }))

function Where() {
  const { pathname, search, hash } = useLocation()
  return <output data-testid="where">{pathname + search + hash}</output>
}

describe('Layout in the static demo', () => {
  it('replaces the user menu with a link to the project', () => {
    usePages.setState({ fetchTree: vi.fn() })
    useBookmarks.setState({ fetchBookmarks: vi.fn() })
    useNotifications.setState({ fetchNotifications: vi.fn() })
    useAuth.setState({ user: { id: 1, username: 'demo', role: 'editor' } })
    render(
      <MemoryRouter>
        <Layout>content</Layout>
      </MemoryRouter>,
    )
    const badge = screen.getByRole('link', { name: 'Read-only demo' })
    expect(badge).toHaveAttribute('href', 'https://github.com/PttCodingMan/JustWiki')
    expect(badge).toHaveAttribute('target', '_blank')
    expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull()
    // Theme and language switchers stay visible on every breakpoint.
    expect(screen.getByRole('button', { name: 'Change theme' }).parentElement.parentElement).not.toHaveClass('max-sm:hidden')
  })

  it('switches the interface to the language a guide page link asks for, then drops the parameter', async () => {
    usePages.setState({ fetchTree: vi.fn() })
    useAuth.setState({ user: { id: 0, username: 'guest', role: 'viewer', anonymous: true } })
    render(
      <MemoryRouter initialEntries={['/page/jPrCMHxK?lang=ja#roles']}>
        <Layout><Where /></Layout>
      </MemoryRouter>,
    )
    try {
      await waitFor(() => expect(i18n.resolvedLanguage).toBe('ja'))
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/page\/jPrCMHxK#roles$/))
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('ignores a language the interface does not have', async () => {
    usePages.setState({ fetchTree: vi.fn() })
    useAuth.setState({ user: { id: 0, username: 'guest', role: 'viewer', anonymous: true } })
    render(
      <MemoryRouter initialEntries={['/page/jPrCMHxK?lang=xx']}>
        <Layout><Where /></Layout>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/page\/jPrCMHxK$/))
    expect(i18n.resolvedLanguage).toBe('en')
  })
})
