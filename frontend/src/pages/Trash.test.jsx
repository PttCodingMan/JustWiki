import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

let authStore = { user: { id: 1, role: 'admin' } }
const pagesStore = { fetchTree: vi.fn() }
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import Trash from './Trash'

const items = [
  {
    id: 1,
    slug: 'aaaa1111',
    title: 'Old plan',
    author_name: 'Alice',
    author_username: 'alice',
    deleted_at: '2026-11-20T10:00:00',
  },
  { id: 2, slug: 'bbbb2222', title: 'Imported', author_name: 'Legacy', author_username: null, deleted_at: null },
  { id: 3, slug: 'cccc3333', title: 'Orphan', author_name: null, deleted_at: '2026-11-21T10:00:00' },
]

function renderTrash() {
  return render(
    <MemoryRouter initialEntries={['/', '/trash']} initialIndex={1}>
      <Routes>
        <Route path="/trash" element={<Trash />} />
        <Route path="/" element={<div>previous page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

function row(title) {
  return screen.getByText(title).closest('tr')
}

beforeEach(() => {
  authStore = { user: { id: 1, role: 'admin' } }
  pagesStore.fetchTree.mockReset()
  pagesStore.fetchTree.mockResolvedValue(undefined)
  api.get.mockReset()
  api.post.mockReset()
  api.delete.mockReset()
  api.get.mockResolvedValue({ data: { items } })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Trash', () => {
  it('lists trashed pages with their author', async () => {
    renderTrash()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(await screen.findByText('Old plan')).toBeInTheDocument()
    expect(within(row('Old plan')).getByRole('link', { name: 'Alice' })).toHaveAttribute('href', '/u/alice')
    expect(within(row('Imported')).getByText('Legacy')).toBeInTheDocument()
    expect(within(row('Imported')).queryByRole('link')).not.toBeInTheDocument()
    expect(within(row('Orphan')).getAllByText('—')).toHaveLength(1)
    expect(within(row('Imported')).getAllByText('—')).toHaveLength(1)
  })

  it('shows the empty state', async () => {
    api.get.mockResolvedValue({ data: {} })
    renderTrash()
    expect(await screen.findByText('Trash is empty')).toBeInTheDocument()
  })

  it('reports a load failure', async () => {
    api.get.mockRejectedValue({ response: { data: { detail: 'Forbidden' } } })
    renderTrash()
    expect(await screen.findByText('Forbidden')).toBeInTheDocument()
  })

  it('falls back to the error message, then to a generic one, when loading fails', async () => {
    api.get.mockRejectedValueOnce(new Error('Network Error'))
    const { unmount } = renderTrash()
    expect(await screen.findByText('Network Error')).toBeInTheDocument()
    unmount()

    api.get.mockRejectedValueOnce({})
    renderTrash()
    expect(await screen.findByText('Failed to load trash')).toBeInTheDocument()
  })

  it('restores a page, refreshes the sidebar and reloads the list', async () => {
    api.post.mockResolvedValue({})
    renderTrash()
    await screen.findByText('Old plan')
    api.get.mockResolvedValue({ data: { items: items.slice(1) } })

    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(screen.queryByText('Old plan')).not.toBeInTheDocument())
    expect(api.post).toHaveBeenCalledWith('/trash/aaaa1111/restore')
    expect(pagesStore.fetchTree).toHaveBeenCalled()
  })

  it('shows why a restore failed', async () => {
    api.post.mockRejectedValueOnce({ response: { data: { detail: 'Only the creator can restore' } } })
    api.post.mockRejectedValueOnce({})
    renderTrash()
    await screen.findByText('Old plan')
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Restore' }))
    expect(await screen.findByText('Only the creator can restore')).toBeInTheDocument()
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Restore' }))
    expect(await screen.findByText('Restore failed')).toBeInTheDocument()
  })

  it('purges a page after confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockResolvedValue({})
    renderTrash()
    await screen.findByText('Old plan')
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Delete forever' }))
    expect(confirm).toHaveBeenCalledWith('Permanently delete "Old plan"? This cannot be undone.')
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/trash/aaaa1111'))
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('does nothing when the purge is not confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderTrash()
    await screen.findByText('Old plan')
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Delete forever' }))
    expect(api.delete).not.toHaveBeenCalled()
  })

  it('shows why a purge failed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockRejectedValueOnce({ response: { data: { detail: 'Locked' } } })
    api.delete.mockRejectedValueOnce({})
    renderTrash()
    await screen.findByText('Old plan')
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Delete forever' }))
    expect(await screen.findByText('Locked')).toBeInTheDocument()
    fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Delete forever' }))
    expect(await screen.findByText('Purge failed')).toBeInTheDocument()
  })

  it('only offers permanent deletion to admins', async () => {
    authStore = { user: { id: 2, role: 'editor' } }
    renderTrash()
    await screen.findByText('Old plan')
    expect(screen.queryByRole('button', { name: 'Delete forever' })).not.toBeInTheDocument()
    expect(screen.getByText(/Only the original creator/)).toBeInTheDocument()
  })

  it('tells admins they can purge', async () => {
    renderTrash()
    expect(await screen.findByText(/As an admin you can permanently purge/)).toBeInTheDocument()
  })

  it('goes back to the previous page', async () => {
    renderTrash()
    await screen.findByText('Old plan')
    fireEvent.click(screen.getByRole('button', { name: '← Back' }))
    expect(await screen.findByText('previous page')).toBeInTheDocument()
  })
})
