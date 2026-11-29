import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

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
