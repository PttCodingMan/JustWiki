import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Sidebar from './Sidebar'
import usePages from '../../store/usePages'
import useBookmarks from '../../store/useBookmarks'
import useAuth from '../../store/useAuth'
import useSettings from '../../store/useSettings'
import i18n from '../../i18n'

// The static demo has no welcome letters: each language's tree is rooted at its tour.
vi.mock('../../lib/demoApi', () => ({ IS_DEMO: true, demoAdapter: vi.fn() }))

const tourTree = [
  { id: 10, title: 'JustWiki Guide', slug: 'tourEn', children: [{ id: 11, title: 'Install', slug: 'tourEn1', children: [] }] },
  { id: 20, title: 'JustWiki 導覽', slug: 'tourTw', children: [{ id: 21, title: '安裝', slug: 'tourTw1', children: [] }] },
]
const expandedOf = (title) => screen.getByRole('button', { name: title }).getAttribute('aria-expanded')

describe('Sidebar in the static demo', () => {
  afterEach(async () => {
    cleanup()
    useSettings.setState({ demo_home_slugs: undefined })
    await act(() => i18n.changeLanguage('en'))
  })

  it('opens only the tour tree in the UI language', async () => {
    usePages.setState({ tree: tourTree, fetchTree: vi.fn() })
    useBookmarks.setState({ bookmarks: [] })
    useAuth.setState({ user: { id: 0, role: 'viewer', anonymous: true } })
    useSettings.setState({ demo_home_slugs: { en: 'tourEn', 'zh-TW': 'tourTw' } })
    await act(() => i18n.changeLanguage('zh-TW'))
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    expect(expandedOf('JustWiki 導覽')).toBe('true')
    expect(expandedOf('JustWiki Guide')).toBe('false')
  })
})
