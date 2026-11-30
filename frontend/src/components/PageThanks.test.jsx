import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import PageThanks from './PageThanks'
import api from '../api/client'

vi.mock('../api/client', () => ({
  default: { post: vi.fn(), delete: vi.fn() },
}))

const thanker = (id, name) => ({
  id, username: `user${id}`, display_name: name, page_version: 1, created_at: '2026-11-30 10:00:00',
})

describe('PageThanks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.post.mockResolvedValue({ data: { ok: true } })
    api.delete.mockResolvedValue({ data: { ok: true } })
  })

  it('renders nothing for guests', () => {
    const { container } = render(<PageThanks slug="s1" authorName="Alice" thanks={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lets a reader thank the author', async () => {
    render(<PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: false }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thank Alice' }))
    expect(await screen.findByText('You thanked Alice')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/pages/s1/thanks')
  })

  it('lets a reader withdraw their thanks', async () => {
    render(<PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    expect(await screen.findByRole('button', { name: 'Thank Alice' })).toBeInTheDocument()
    expect(api.delete).toHaveBeenCalledWith('/pages/s1/thanks')
  })

  it('reverts and reports the error when thanking fails', async () => {
    api.post.mockRejectedValue(new Error('boom'))
    const onError = vi.fn()
    render(<PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: false }} onError={onError} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thank Alice' }))
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Could not send your thanks'))
    expect(screen.getByRole('button', { name: 'Thank Alice' })).toBeInTheDocument()
  })

  it('renders nothing for an author nobody has thanked yet', () => {
    const { container } = render(
      <PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: false, count: 0, users: [] }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the author every name when three or fewer people thanked them', () => {
    const users = [thanker(2, 'Bo'), thanker(3, 'Cy'), thanker(4, 'Di')]
    const { container } = render(
      <PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: false, count: 3, users }} />,
    )
    expect(container).toHaveTextContent('Bo, Cy, and Di thanked you')
    expect(screen.queryByRole('button', { name: /Thank/ })).toBeNull()
  })

  it('collapses more than three names into a list the author can open', () => {
    const users = [thanker(2, 'Bo'), thanker(3, 'Cy'), thanker(4, 'Di'), thanker(5, 'Ed')]
    const { container } = render(
      <PageThanks slug="s1" authorName="Alice" thanks={{ thanked_by_me: false, count: 4, users }} />,
    )
    expect(container).toHaveTextContent('Bo, Cy and 2 others thanked you')
    fireEvent.click(screen.getByRole('button', { name: '2 others' }))
    const list = screen.getByRole('list')
    expect(list).toHaveTextContent('Bo')
    expect(list).toHaveTextContent('Ed')
  })
})
