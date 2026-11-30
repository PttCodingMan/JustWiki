import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Layout from './Layout'
import useAuth from '../../store/useAuth'
import usePages from '../../store/usePages'
import useBookmarks from '../../store/useBookmarks'
import useNotifications from '../../store/useNotifications'

// The static demo build has no backend: no sign-in, no user menu.
vi.mock('../../lib/demoApi', () => ({ IS_DEMO: true, demoAdapter: vi.fn() }))
vi.mock('../../api/client', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: {} })) } }))
vi.mock('./Sidebar', () => ({ default: () => <aside /> }))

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
})
