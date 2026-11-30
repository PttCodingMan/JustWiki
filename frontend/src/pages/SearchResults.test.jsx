import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

import api from '../api/client'
import SearchResults from './SearchResults'

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/search" element={<SearchResults />} />
      </Routes>
    </MemoryRouter>,
  )
}

function searchedQueries() {
  return api.get.mock.calls.filter(([url]) => url === '/search').map(([, opts]) => opts.params.q)
}

describe('SearchResults', () => {
  beforeEach(() => {
    api.get.mockReset()
    api.get.mockImplementation((url) =>
      Promise.resolve({ data: url === '/search' ? { results: [], total: 0 } : [] }),
    )
  })

  it('lets the reader refine the query without leaving the page', async () => {
    renderAt('/search?q=deploy')
    const box = await screen.findByRole('searchbox')
    expect(box).toHaveValue('deploy')

    fireEvent.change(box, { target: { value: 'release notes' } })
    fireEvent.submit(box.closest('form'))

    await waitFor(() => expect(searchedQueries()).toContain('release notes'))
  })
})

describe('SearchResults rendering', () => {
  beforeEach(() => {
    api.get.mockReset()
  })

  function serve({ results = [], total = results.length, tags = [] } = {}) {
    api.get.mockImplementation((url) => {
      if (url === '/search') return Promise.resolve({ data: { results, total } })
      if (url === '/tags') return Promise.resolve({ data: tags })
      return Promise.reject(new Error(url))
    })
  }

  const hit = {
    id: 1,
    slug: 'Ab12Cd34',
    title: 'Deploy guide',
    snippet: 'How to <mark>deploy</mark><script>alert(1)</script><img src=x onerror=alert(1)>',
    view_count: 3,
    updated_at: '2026-11-20T10:00:00',
    page_type: 'document',
  }

  it('lists hits with a sanitized, highlighted snippet', async () => {
    serve({ results: [hit, { ...hit, id: 2, slug: 'mm', title: 'Plan', page_type: 'mindmap', snippet: null }] })
    renderAt('/search?q=deploy')
    const link = await screen.findByRole('link', { name: /Deploy guide/ })
    expect(link).toHaveAttribute('href', '/page/Ab12Cd34')
    expect(screen.getByText('2 results found')).toBeInTheDocument()
    expect(link.querySelector('mark')).toHaveTextContent('deploy')
    expect(link.querySelector('script')).toBeNull()
    expect(link.querySelector('img')).toBeNull()
    expect(link).toHaveTextContent('3 views')
    expect(screen.getByRole('link', { name: /Plan/ })).toHaveTextContent('Mind map')
    expect(link).not.toHaveTextContent('Mind map')
  })

  it('says when nothing matched', async () => {
    serve()
    renderAt('/search?q=zzz')
    expect(await screen.findByText('No results found for "zzz"')).toBeInTheDocument()
    expect(screen.getByText('0 results found')).toBeInTheDocument()
  })

  it('does not search without a query', async () => {
    serve()
    renderAt('/search')
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/tags'))
    expect(searchedQueries()).toEqual([])
  })

  it('narrows the search by tag and keeps the tag when refining', async () => {
    serve({ tags: [{ id: 1, name: 'ops', page_count: 4 }] })
    renderAt('/search?q=deploy')
    fireEvent.click(await screen.findByRole('button', { name: /ops/ }))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', {
        params: { q: 'deploy', page: 1, per_page: 20, tag: 'ops' },
      }),
    )

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rollback' } })
    fireEvent.submit(screen.getByRole('search'))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', {
        params: { q: 'rollback', page: 1, per_page: 20, tag: 'ops' },
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', { params: { q: 'rollback', page: 1, per_page: 20 } }),
    )
  })

  it('starts filtered when the URL carries a tag', async () => {
    serve({ tags: [{ id: 1, name: 'ops', page_count: 4 }] })
    renderAt('/search?q=deploy&tag=ops')
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/search', {
        params: { q: 'deploy', page: 1, per_page: 20, tag: 'ops' },
      }),
    )
  })

  it('lists a tag on its own when linked from Home with an empty query', async () => {
    serve({ results: [hit], tags: [{ id: 1, name: 'ops', page_count: 1 }] })
    renderAt('/search?q=&tag=ops')
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/search', {
        params: { q: '', page: 1, per_page: 20, tag: 'ops' },
      }),
    )
    expect(await screen.findByRole('link', { name: /Deploy guide/ })).toBeInTheDocument()

    // Dropping the tag with no query leaves nothing to search for.
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: /Deploy guide/ })).toBeNull())
    expect(searchedQueries()).toEqual([''])
  })

  it('names the tag when a tag-only listing is empty', async () => {
    serve({ tags: [{ id: 1, name: 'ops', page_count: 0 }] })
    renderAt('/search?tag=ops')
    expect(await screen.findByText('No results found for "#ops"')).toBeInTheDocument()
  })

  it('follows the URL when its tag changes while the page is open', async () => {
    serve({ tags: [{ id: 1, name: 'ops', page_count: 1 }, { id: 2, name: 'dev', page_count: 1 }] })
    function Nav() {
      const navigate = useNavigate()
      return (
        <>
          <button onClick={() => navigate('/search?q=deploy&tag=dev')}>go-dev</button>
          <button onClick={() => navigate('/search?q=deploy')}>go-none</button>
        </>
      )
    }
    render(
      <MemoryRouter initialEntries={['/search?q=deploy&tag=ops']}>
        <Nav />
        <Routes>
          <Route path="/search" element={<SearchResults />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', {
        params: { q: 'deploy', page: 1, per_page: 20, tag: 'ops' },
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'go-dev' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', {
        params: { q: 'deploy', page: 1, per_page: 20, tag: 'dev' },
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'go-none' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith('/search', { params: { q: 'deploy', page: 1, per_page: 20 } }),
    )
  })

  it('ignores a blank or unchanged query', async () => {
    serve()
    renderAt('/search?q=deploy')
    const box = await screen.findByRole('searchbox')
    await waitFor(() => expect(searchedQueries()).toEqual(['deploy']))

    fireEvent.change(box, { target: { value: '   ' } })
    fireEvent.submit(box.closest('form'))
    fireEvent.change(box, { target: { value: ' deploy ' } })
    fireEvent.submit(box.closest('form'))
    expect(searchedQueries()).toEqual(['deploy'])
  })
})
