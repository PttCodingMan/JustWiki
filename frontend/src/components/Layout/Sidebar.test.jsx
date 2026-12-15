import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, createEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import usePages from '../../store/usePages'
import useBookmarks from '../../store/useBookmarks'
import useAuth from '../../store/useAuth'
import useSettings from '../../store/useSettings'
import i18n from '../../i18n'

// Mock the stores
vi.mock('../../store/usePages', () => ({
  default: vi.fn(),
}))
vi.mock('../../store/useBookmarks', () => ({
  default: vi.fn(),
}))
vi.mock('../../store/useAuth', () => ({
  default: vi.fn(),
}))

// The components read stores through selectors (`useX((s) => s.field)`),
// so the mocks must apply the selector to the fake state.
const mockStore = (hook, state) => hook.mockImplementation((sel) => (sel ? sel(state) : state))

describe('Sidebar Component', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    
    // Default mock implementation
    mockStore(usePages, {
      tree: [
        { id: 1, title: 'Root Page', slug: 'root', children: [] },
        { id: 2, title: 'Parent Page', slug: 'parent', children: [
          { id: 3, title: 'Child Page', slug: 'child', children: [] }
        ]}
      ],
      movePage: vi.fn(),
      deletePage: vi.fn(),
      fetchTree: vi.fn(),
    })
    
    mockStore(useBookmarks, {
      bookmarks: [
        { id: 1, title: 'Bookmarked Page', slug: 'bookmarked' }
      ],
    })
    
    mockStore(useAuth, {
      user: { role: 'admin' },
    })
  })

  it('shows a blog without its posts, which its page lists instead', () => {
    mockStore(usePages, {
      tree: [
        { id: 7, title: 'Field Notes', slug: 'notes', is_blog: true, children: [
          { id: 8, title: 'First post', slug: 'post1', children: [] },
        ] },
      ],
      movePage: vi.fn(),
      deletePage: vi.fn(),
      fetchTree: vi.fn(),
    })
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )

    expect(screen.getByText('Field Notes')).toBeInTheDocument()
    expect(screen.queryByText('First post')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Field Notes' })).toBeNull()
  })

  it('renders quick links', () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    
    expect(screen.getByText('Recent Changes')).toBeDefined()
    expect(screen.getByText('Graph View')).toBeDefined()
    expect(screen.getByText('Admin')).toBeDefined()
  })

  it('does not render admin link for non-admin user', () => {
    mockStore(useAuth, {
      user: { role: 'editor' },
    })
    
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    
    expect(screen.queryByText('Admin')).toBeNull()
  })

  it('renders bookmarks', () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    
    expect(screen.getByText('Bookmarks')).toBeDefined()
    expect(screen.getByText('Bookmarked Page')).toBeDefined()
  })

  it('renders page tree', () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    
    expect(screen.getByText('Pages')).toBeDefined()
    expect(screen.getByText('Root Page')).toBeDefined()
    expect(screen.getByText('Parent Page')).toBeDefined()
  })

  it('shows child pages when parent is expanded', () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )

    // Parent Page should be visible
    const parentNode = screen.getByText('Parent Page')
    expect(parentNode).toBeDefined()

    // Child Page should be visible because depth < 1 or isActive is true
    // In TreeNode: const [expanded, setExpanded] = useState(isActive || depth < 1)
    // For Parent Page, depth is 0, so it's expanded by default.
    expect(screen.getByText('Child Page')).toBeDefined()
  })

  it('hides page action menus for viewers', () => {
    mockStore(useAuth, { user: { role: 'viewer' } })

    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )

    // Editor/admin renders a "Page actions for <title>" button per tree
    // node. Viewers must not see any of them.
    expect(screen.queryAllByRole('button', { name: /Page actions for/i })).toHaveLength(0)
  })

  it('shows a page action menu with new/edit/delete for editors', () => {
    mockStore(useAuth, { user: { role: 'editor' } })

    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )

    const menuButtons = screen.queryAllByRole('button', { name: /Page actions for/i })
    expect(menuButtons.length).toBeGreaterThan(0)

    fireEvent.click(menuButtons[0])
    expect(screen.getByRole('menuitem', { name: 'New subpage' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDefined()
  })

  it('expands the ancestors of a deeply nested active page', () => {
    mockStore(usePages, {
      tree: [
        { id: 10, title: 'Top', slug: 'top', children: [
          { id: 11, title: 'Middle', slug: 'middle', children: [
            { id: 12, title: 'Deep', slug: 'deep', children: [] },
          ] },
        ] },
        { id: 20, title: 'Other', slug: 'other', children: [
          { id: 21, title: 'Other Child', slug: 'other-child', children: [
            { id: 22, title: 'Hidden Grandchild', slug: 'hidden', children: [] },
          ] },
        ] },
      ],
      movePage: vi.fn(),
      deletePage: vi.fn(),
      fetchTree: vi.fn(),
    })

    render(
      <MemoryRouter initialEntries={['/page/deep']}>
        <Sidebar />
      </MemoryRouter>
    )

    // Middle (depth 1) is only expanded because it's on the active path.
    expect(screen.getByText('Deep')).toBeDefined()
    // Off-path depth-1 rows stay collapsed.
    expect(screen.getByText('Other Child')).toBeDefined()
    expect(screen.queryByText('Hidden Grandchild')).toBeNull()
  })

  it('closes the page action menu on an outside click', () => {
    mockStore(useAuth, { user: { role: 'editor' } })
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    fireEvent.click(screen.getAllByRole('button', { name: /Page actions for/i })[0])
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDefined()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
  })

  it('opens the delete confirmation from the page action menu', () => {
    mockStore(useAuth, { user: { role: 'editor' } })
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /Page actions for/i })[0])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(screen.getByText('"Root Page"')).toBeDefined()
  })

  it('navigates on a plain click of a tree link, but leaves modified clicks to the browser', () => {
    const LocationProbe = () => <div data-testid="loc">{useLocation().pathname}</div>
    render(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar />
        <LocationProbe />
      </MemoryRouter>
    )
    const link = screen.getByText('Child Page').closest('a')
    expect(link.getAttribute('href')).toBe('/page/child')

    // Ctrl/Cmd-click: not intercepted (browser opens a new tab).
    const ctrlClick = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    link.dispatchEvent(ctrlClick)
    expect(ctrlClick.defaultPrevented).toBe(false)
    expect(screen.getByTestId('loc').textContent).toBe('/')

    fireEvent.click(link)
    expect(screen.getByTestId('loc').textContent).toBe('/page/child')
  })

  describe('drag and drop', () => {
    let movePage
    beforeEach(() => {
      movePage = vi.fn(() => Promise.resolve())
      mockStore(useAuth, { user: { role: 'editor' } })
      mockStore(usePages, {
        tree: [
          { id: 1, title: 'Root Page', slug: 'root', children: [] },
          { id: 2, title: 'Parent Page', slug: 'parent', children: [
            { id: 3, title: 'Child Page', slug: 'child', children: [] },
          ] },
        ],
        movePage,
        deletePage: vi.fn(),
        fetchTree: vi.fn(),
      })
    })

    const rowOf = (title) => {
      const row = screen.getByText(title).closest('[draggable="true"]')
      row.getBoundingClientRect = () => ({ top: 0, height: 100 })
      return row
    }
    // jsdom has no DragEvent, so clientY must be attached by hand.
    const dragOver = (row, clientY, dataTransfer = {}) => {
      const ev = createEvent.dragOver(row, { dataTransfer })
      Object.defineProperty(ev, 'clientY', { value: clientY })
      fireEvent(row, ev)
    }
    const payload = (data) => ({ getData: () => (typeof data === 'string' ? data : JSON.stringify(data)) })

    function dragOnto(title, clientY, data) {
      const row = rowOf(title)
      const over = { dropEffect: null }
      dragOver(row, clientY, over)
      expect(over.dropEffect).toBe('move')
      fireEvent.drop(row, { dataTransfer: payload(data) })
      return row
    }

    it('writes the dragged page into the drag payload', () => {
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      const setData = vi.fn()
      const dt = { setData, effectAllowed: null }
      fireEvent.dragStart(rowOf('Child Page'), { dataTransfer: dt })
      expect(JSON.parse(setData.mock.calls[0][1])).toEqual({ slug: 'child', id: 3, parentId: 2 })
      expect(dt.effectAllowed).toBe('move')
    })

    it('shows a drop indicator for each zone and clears it on leave', () => {
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      const row = rowOf('Root Page')
      dragOver(row, 10)
      expect(row.className).toContain('inset_0_2px_0')
      dragOver(row, 90)
      expect(row.className).toContain('inset_0_-2px_0')
      dragOver(row, 50)
      expect(row.className).toContain('bg-primary-soft')
      fireEvent.dragLeave(row)
      expect(row.className).not.toContain('bg-primary-soft')
    })

    it('moves a page inside, before, or after the target', async () => {
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      const moving = { slug: 'child', id: 3, parentId: 2 }
      dragOnto('Root Page', 50, moving)
      await waitFor(() => expect(movePage).toHaveBeenLastCalledWith('child', 1, 0))
      dragOnto('Parent Page', 10, moving)
      await waitFor(() => expect(movePage).toHaveBeenLastCalledWith('child', null, 1))
      dragOnto('Root Page', 90, moving)
      await waitFor(() => expect(movePage).toHaveBeenLastCalledWith('child', null, 1))
      expect(movePage).toHaveBeenCalledTimes(3)
    })

    it('ignores drops onto itself and unreadable payloads', () => {
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      dragOnto('Root Page', 50, { slug: 'root', id: 1, parentId: null })
      dragOnto('Root Page', 50, 'not json')
      expect(movePage).not.toHaveBeenCalled()
    })

    it('alerts when the move is refused', async () => {
      const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
      movePage.mockRejectedValueOnce({ response: { data: { detail: 'Would change access' } } })
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      dragOnto('Root Page', 50, { slug: 'child', id: 3 })
      await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Would change access'))
      movePage.mockRejectedValueOnce(new Error('x'))
      dragOnto('Root Page', 50, { slug: 'child', id: 3 })
      await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Could not move the page.'))
      alertSpy.mockRestore()
    })

    it('does not make rows draggable for viewers', () => {
      mockStore(useAuth, { user: { role: 'viewer' } })
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      expect(screen.getByText('Root Page').closest('[draggable="true"]')).toBeNull()
    })
  })

  describe('page actions', () => {
    let deletePage, fetchTree
    const LocationProbe = () => <div data-testid="loc">{useLocation().pathname + useLocation().search}</div>

    beforeEach(() => {
      deletePage = vi.fn(() => Promise.resolve())
      fetchTree = vi.fn(() => Promise.resolve())
      mockStore(useAuth, { user: { role: 'editor' } })
      mockStore(usePages, {
        tree: [
          { id: 1, title: 'Root Page', slug: 'root', children: [] },
          { id: 2, title: 'Parent Page', slug: 'parent', children: [
            { id: 3, title: 'Child Page', slug: 'child', children: [] },
          ] },
        ],
        movePage: vi.fn(),
        deletePage,
        fetchTree,
      })
    })

    const renderAt = (path) => render(
      <MemoryRouter initialEntries={[path]}>
        <Sidebar />
        <LocationProbe />
      </MemoryRouter>,
    )
    const openMenu = (title) => fireEvent.click(screen.getByRole('button', { name: `Page actions for ${title}` }))

    it('navigates to new-subpage and edit', () => {
      renderAt('/')
      openMenu('Parent Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'New subpage' }))
      expect(screen.getByTestId('loc')).toHaveTextContent('/new?parent=2')
      expect(screen.queryByRole('menu')).toBeNull()
      openMenu('Child Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
      expect(screen.getByTestId('loc')).toHaveTextContent('/page/child/edit')
    })

    it('deletes after confirmation and goes home when the page was open', async () => {
      renderAt('/page/child')
      openMenu('Parent Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('bg-red-600')))
      await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent(/^\/$/))
      expect(deletePage).toHaveBeenCalledWith('parent')
      expect(fetchTree).toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('stays on the current page after deleting an unrelated page', async () => {
      renderAt('/page/child')
      openMenu('Root Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('bg-red-600')))
      await waitFor(() => expect(fetchTree).toHaveBeenCalled())
      expect(screen.getByTestId('loc')).toHaveTextContent('/page/child')
    })

    it('warns that the subpages go to the trash too', () => {
      renderAt('/')
      openMenu('Parent Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      expect(screen.getByText('Its subpage will move to the trash with it.')).toBeInTheDocument()
    })

    it('does not mention subpages for a page without any', () => {
      renderAt('/')
      openMenu('Root Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      expect(screen.queryByText(/move to the trash with it/)).toBeNull()
    })

    it('cancels the delete confirmation', () => {
      renderAt('/')
      openMenu('Root Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(deletePage).not.toHaveBeenCalled()
    })

    it('logs a failed delete', async () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      deletePage.mockRejectedValueOnce(new Error('nope'))
      renderAt('/')
      openMenu('Root Page')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('bg-red-600')))
      await waitFor(() => expect(err).toHaveBeenCalledWith('Delete failed:', expect.any(Error)))
      expect(fetchTree).not.toHaveBeenCalled()
      err.mockRestore()
    })

    it('collapses and expands a parent row', () => {
      renderAt('/')
      const toggle = screen.getByRole('button', { name: 'Parent Page' })
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(toggle)
      expect(screen.queryByText('Child Page')).toBeNull()
      fireEvent.click(toggle)
      expect(screen.getByText('Child Page')).toBeInTheDocument()
    })
  })

  it('shows an empty-tree hint', () => {
    mockStore(usePages, { tree: [], movePage: vi.fn(), deletePage: vi.fn(), fetchTree: vi.fn() })
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    expect(screen.getByText('No pages yet')).toBeInTheDocument()
  })

  it('highlights the active quick link and bookmark', () => {
    render(
      <MemoryRouter initialEntries={['/page/bookmarked']}>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.getByText('Bookmarked Page').closest('a')).toHaveClass('bg-sidebar-active')
    expect(screen.getByText('Recent Changes').closest('a')).not.toHaveClass('bg-sidebar-active')
  })

  it('highlights the quick link for the current route', () => {
    render(
      <MemoryRouter initialEntries={['/activity']}>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.getByText('Recent Changes').closest('a')).toHaveClass('bg-sidebar-active')
    expect(screen.getByText('Graph View').closest('a')).not.toHaveClass('bg-sidebar-active')
  })

  describe('welcome letters', () => {
    const letterTree = [
      { id: 10, title: 'Guide', slug: 'gEn', children: [{ id: 11, title: 'Install', slug: 'gEn1', children: [] }] },
      { id: 20, title: '導覽', slug: 'gTw', children: [{ id: 21, title: '安裝', slug: 'gTw1', children: [] }] },
      { id: 30, title: 'ガイド', slug: 'gJa', children: [{ id: 31, title: 'インストール', slug: 'gJa1', children: [] }] },
      { id: 40, title: 'Team', slug: 'team', children: [{ id: 41, title: 'Members', slug: 'members', children: [] }] },
    ]
    const welcomes = { en: 'gEn', 'zh-TW': 'gTw', ja: 'gJa' }
    const expandedOf = (title) => screen.getByRole('button', { name: title }).getAttribute('aria-expanded')

    beforeEach(() => {
      mockStore(usePages, { tree: letterTree, movePage: vi.fn(), deletePage: vi.fn(), fetchTree: vi.fn() })
      useSettings.setState({ welcome_page_slugs: welcomes })
    })
    afterEach(async () => {
      cleanup()
      useSettings.setState({ welcome_page_slugs: {} })
      await act(() => i18n.changeLanguage('en'))
    })

    it('opens only the letter in the UI language', async () => {
      await act(() => i18n.changeLanguage('zh-TW'))
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      expect(expandedOf('導覽')).toBe('true')
      expect(expandedOf('Guide')).toBe('false')
      expect(expandedOf('ガイド')).toBe('false')
      expect(expandedOf('Team')).toBe('true')
    })

    it('falls back to the English letter when the language has none', async () => {
      await act(() => i18n.changeLanguage('ko'))
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      expect(expandedOf('Guide')).toBe('true')
      expect(expandedOf('導覽')).toBe('false')
      expect(expandedOf('ガイド')).toBe('false')
    })

    it('follows a language switch and late-loading settings', async () => {
      useSettings.setState({ welcome_page_slugs: {} })
      render(<MemoryRouter><Sidebar /></MemoryRouter>)
      expect(expandedOf('ガイド')).toBe('true')
      act(() => useSettings.setState({ welcome_page_slugs: welcomes }))
      expect(expandedOf('Guide')).toBe('true')
      expect(expandedOf('ガイド')).toBe('false')
      await act(() => i18n.changeLanguage('ja'))
      expect(expandedOf('ガイド')).toBe('true')
      expect(expandedOf('Guide')).toBe('false')
    })

    it('keeps another language\'s letter open while viewing one of its pages', async () => {
      render(<MemoryRouter initialEntries={['/page/gJa1']}><Sidebar /></MemoryRouter>)
      expect(expandedOf('ガイド')).toBe('true')
      expect(screen.getByText('インストール')).toBeInTheDocument()
    })
  })
})
