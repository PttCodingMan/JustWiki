import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import api from '../../api/client'
import BlogPosts from './BlogPosts'

vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }))

const POSTS = {
  posts: [
    { slug: 'p3', title: 'Lantern repairs', published_at: '2025-11-03 09:00:00', tags: ['workshop'], excerpt: 'Wick and glass.' },
    { slug: 'p2', title: 'Spring inventory', published_at: '2025-03-21 09:00:00', tags: [], excerpt: 'Counting jars.' },
    { slug: 'p1', title: 'First entry', published_at: '2024-12-30 09:00:00', tags: ['workshop', 'notes'], excerpt: 'Hello.' },
  ],
  total: 3,
  page: 1,
  per_page: 20,
  tags: [{ name: 'workshop', count: 2 }, { name: 'notes', count: 1 }],
  years: [{ year: 2025, count: 2 }, { year: 2024, count: 1 }],
}

function Where() {
  const { search } = useLocation()
  return <output data-testid="where">{search}</output>
}

function renderAt(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/page/blog1${search}`]}>
      <Routes>
        <Route path="/page/:slug" element={<><BlogPosts slug="blog1" /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('BlogPosts', () => {
  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({ data: POSTS })
  })

  it('lists the posts newest first under the year they were published', async () => {
    renderAt()

    const years = await screen.findAllByRole('heading', { level: 2 })
    expect(years.map((h) => h.textContent)).toEqual(['2025', '2024'])
    const first = screen.getByRole('article', { name: 'Lantern repairs' })
    expect(within(first).getByRole('link', { name: 'Lantern repairs' })).toHaveAttribute('href', '/page/p3')
    expect(within(first).getByText('Wick and glass.')).toBeInTheDocument()
    expect(within(first).getByText('3')).toBeInTheDocument()
    expect(within(first).getByRole('time')).toHaveAttribute('dateTime', '2025-11-03T09:00:00Z')
    expect(api.get).toHaveBeenCalledWith('/pages/blog1/posts', { params: { page: 1, per_page: 20 } })
  })

  it('narrows the list to a tag or a year from the address', async () => {
    renderAt('?tag=workshop')

    await screen.findByRole('article', { name: 'Lantern repairs' })
    expect(api.get).toHaveBeenCalledWith('/pages/blog1/posts', { params: { page: 1, per_page: 20, tag: 'workshop' } })
    expect(screen.getByText(/workshop/, { selector: '.blog-filter-note *, .blog-filter-note' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'All posts' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^$/)
  })

  it('links each year and tag to the posts it holds', async () => {
    renderAt()

    const archive = await screen.findByRole('navigation', { name: 'Archive' })
    expect(within(archive).getByRole('link', { name: /2024/ })).toHaveAttribute('href', '/page/blog1?year=2024')
    expect(within(archive).getByRole('link', { name: /notes/ })).toHaveAttribute('href', '/page/blog1?tag=notes')
  })

  it('leaves out the year archive when every post is from the same year', async () => {
    api.get.mockResolvedValue({ data: { ...POSTS, years: [{ year: 2025, count: 3 }] } })
    renderAt()

    const archive = await screen.findByRole('navigation', { name: 'Archive' })
    expect(within(archive).queryByRole('link', { name: /2025/ })).toBeNull()
    expect(within(archive).getByRole('link', { name: /notes/ })).toBeInTheDocument()
  })

  it('pages through older and newer posts', async () => {
    api.get.mockResolvedValue({ data: { ...POSTS, total: 45, page: 2 } })
    renderAt('?page=2')

    const pager = await screen.findByRole('navigation', { name: 'Pages of posts' })
    expect(within(pager).getByRole('link', { name: 'Newer posts' })).toHaveAttribute('href', '/page/blog1')
    expect(within(pager).getByRole('link', { name: 'Older posts' })).toHaveAttribute('href', '/page/blog1?page=3')
    expect(within(pager).getByText('Page 2 of 3')).toBeInTheDocument()
  })

  it('tells the writer how to add the first post', async () => {
    api.get.mockResolvedValue({ data: { ...POSTS, posts: [], total: 0, tags: [], years: [] } })
    renderAt()

    expect(await screen.findByText(/No posts yet/)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Archive' })).toBeNull()
  })
})
