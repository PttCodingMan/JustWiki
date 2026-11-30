import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const pagesStore = { pages: [], total: 0, loading: false, fetchPages: vi.fn() }
const tagsStore = { allTags: [], fetchAllTags: vi.fn() }
vi.mock('../store/usePages', () => ({ default: () => pagesStore }))
vi.mock('../store/useTags', () => ({ default: () => tagsStore }))
vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))

import useSettings from '../store/useSettings'
import Home from './Home'

function pageRow(id) {
  return { id, slug: `slug${id}`, title: `Page ${id}`, view_count: id, updated_at: '2026-11-20T10:00:00' }
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/page/:slug" element={<div>pinned page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  Object.assign(pagesStore, { pages: [], total: 0, loading: false })
  pagesStore.fetchPages.mockReset()
  tagsStore.allTags = []
  tagsStore.fetchAllTags.mockReset()
  useSettings.setState({ site_name: 'Team Wiki', home_page_slug: '', loaded: true })
})

describe('Home', () => {
  it('renders nothing until settings have loaded', () => {
    useSettings.setState({ loaded: false })
    const { container } = renderHome()
    expect(container).toBeEmptyDOMElement()
  })

  it('redirects to the pinned home page without listing pages', () => {
    useSettings.setState({ home_page_slug: 'pinned01' })
    renderHome()
    expect(screen.getByText('pinned page')).toBeInTheDocument()
    expect(pagesStore.fetchPages).not.toHaveBeenCalled()
    expect(tagsStore.fetchAllTags).not.toHaveBeenCalled()
  })

  it('sets the tab title and restores it on unmount', () => {
    const { unmount } = renderHome()
    expect(document.title).toBe('Home - Team Wiki')
    unmount()
    expect(document.title).toBe('Team Wiki')
  })

  it('shows a skeleton while loading', () => {
    pagesStore.loading = true
    renderHome()
    expect(screen.getByLabelText('Loading...')).toHaveAttribute('aria-busy', 'true')
  })

  it('invites the user to create the first page when the wiki is empty', () => {
    renderHome()
    expect(screen.getByText('No pages yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create your first page' })).toHaveAttribute('href', '/new')
    expect(pagesStore.fetchPages).toHaveBeenCalledWith(1, 20)
    expect(tagsStore.fetchAllTags).toHaveBeenCalled()
  })

  it('lists pages with view counts and tag filters', () => {
    pagesStore.pages = [pageRow(1), pageRow(2)]
    pagesStore.total = 2
    tagsStore.allTags = [{ id: 1, name: 'ops & infra', page_count: 3 }]
    renderHome()
    expect(screen.getByText('2 pages')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Page 1/ })).toHaveAttribute('href', '/page/slug1')
    expect(screen.getByText('1 view')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /ops & infra/ })).toHaveAttribute(
      'href',
      '/search?q=&tag=ops%20%26%20infra',
    )
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
  })

  it('pages through long lists', () => {
    pagesStore.pages = [pageRow(1)]
    pagesStore.total = 45
    renderHome()
    const prev = screen.getByRole('button', { name: 'Previous' })
    const next = screen.getByRole('button', { name: 'Next' })
    expect(prev).toBeDisabled()
    expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page')

    fireEvent.click(next)
    expect(pagesStore.fetchPages).toHaveBeenLastCalledWith(2, 20)
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(pagesStore.fetchPages).toHaveBeenLastCalledWith(3, 20)
    expect(next).toBeDisabled()

    fireEvent.click(next)
    expect(pagesStore.fetchPages).toHaveBeenCalledTimes(3)
    fireEvent.click(prev)
    expect(pagesStore.fetchPages).toHaveBeenLastCalledWith(2, 20)
  })
})
