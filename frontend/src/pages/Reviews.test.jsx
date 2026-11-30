import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))

import api from '../api/client'
import Reviews from './Reviews'

const items = [
  {
    page_id: 1,
    slug: 'late0001',
    title: 'Runbook',
    status: 'overdue',
    days_left: -3,
    owner_username: 'alice',
    owner_name: 'Alice',
  },
  { page_id: 2, slug: 'soon0002', title: 'Onboarding', status: 'due_soon', days_left: 2, owner_username: 'bob', owner_name: null },
  { page_id: 3, slug: 'okay0003', title: 'Glossary', status: 'ok', days_left: 40, owner_username: null },
]

function renderReviews() {
  return render(
    <MemoryRouter>
      <Reviews />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  api.get.mockReset()
})

describe('Reviews', () => {
  it('lists pages under review with status, due text and owner', async () => {
    api.get.mockResolvedValue({ data: { items } })
    renderReviews()
    expect(screen.getByText('Loading...')).toBeInTheDocument()

    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByRole('link', { name: 'Runbook' })).toHaveAttribute('href', '/page/late0001')
    expect(rows[0]).toHaveTextContent('Overdue')
    expect(rows[0]).toHaveTextContent('review overdue by 3 days')
    expect(within(rows[0]).getByRole('link', { name: 'Alice' })).toHaveAttribute('href', '/u/alice')
    expect(rows[1]).toHaveTextContent('review due in 2 days')
    expect(within(rows[1]).getByRole('link', { name: 'bob' })).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('No owner')
    expect(api.get).toHaveBeenCalledWith('/reviews', { params: { scope: 'all' } })
  })

  it('switches to the pages the user owns', async () => {
    api.get.mockResolvedValue({ data: { items: [] } })
    renderReviews()
    expect(await screen.findByText(/No pages have review turned on yet/)).toBeInTheDocument()
    const mine = screen.getByRole('tab', { name: 'Owned by me' })
    expect(mine).toHaveAttribute('aria-selected', 'false')

    fireEvent.click(mine)
    expect(await screen.findByText("You don't own any pages under review.")).toBeInTheDocument()
    expect(mine).toHaveAttribute('aria-selected', 'true')
    expect(api.get).toHaveBeenLastCalledWith('/reviews', { params: { scope: 'mine' } })

    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/reviews', { params: { scope: 'all' } }))
  })

  it('treats a missing items list as empty', async () => {
    api.get.mockResolvedValue({ data: {} })
    renderReviews()
    expect(await screen.findByText(/No pages have review turned on yet/)).toBeInTheDocument()
  })

  it('shows the server error, or a generic one', async () => {
    api.get.mockRejectedValueOnce({ response: { data: { detail: 'Database locked' } } })
    const { unmount } = renderReviews()
    expect(await screen.findByText('Database locked')).toBeInTheDocument()
    unmount()

    api.get.mockRejectedValueOnce(new Error('network'))
    renderReviews()
    expect(await screen.findByText('Failed to load reviews.')).toBeInTheDocument()
  })
})
