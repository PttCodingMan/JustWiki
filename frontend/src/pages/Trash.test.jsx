import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

let authStore = { user: { id: 1, role: 'admin' } }
const pagesStore = { fetchTree: vi.fn() }
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../components/Viewer/MarkdownViewer', () => ({
  default: ({ content }) => <div data-testid="md-viewer">{content}</div>,
}))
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
    content_md: '# Plan\n\nkeep this?',
  },
  { id: 2, slug: 'bbbb2222', title: 'Imported', author_name: 'Legacy', author_username: null, deleted_at: null, content_md: '   ' },
  {
    id: 3,
    descendant_count: 2,
    slug: 'cccc3333',
    title: 'Orphan',
    author_name: null,
    deleted_at: '2026-11-21T10:00:00',
    content_md: '# Root',
  },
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

  it('marks a trashed tree with its subpage count', async () => {
    renderTrash()
    await screen.findByText('Old plan')
    expect(within(row('Orphan')).getByText('+ 2 subpages')).toBeInTheDocument()
    expect(within(row('Old plan')).queryByText(/subpage/)).not.toBeInTheDocument()
  })

  it('warns that purging a tree removes its subpages too', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockResolvedValue({})
    renderTrash()
    await screen.findByText('Orphan')
    fireEvent.click(within(row('Orphan')).getByRole('button', { name: 'Delete forever' }))
    expect(confirm).toHaveBeenCalledWith(
      'Permanently delete "Orphan" and its 2 subpages? This cannot be undone.',
    )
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

  // 回收桶是側欄的一站，不是從某一頁點進來的子頁面，離開靠側欄
  it('has no back button of its own', async () => {
    renderTrash()
    await screen.findByText('Old plan')
    expect(screen.queryByRole('button', { name: /Back/ })).not.toBeInTheDocument()
  })

  describe('preview', () => {
    function openPreview(title) {
      fireEvent.click(within(row(title)).getByRole('button', { name: title }))
      return screen.getByRole('dialog')
    }

    it('shows a trashed page\'s content without restoring it', async () => {
      renderTrash()
      await screen.findByText('Old plan')
      const dialog = openPreview('Old plan')
      expect(within(dialog).getByRole('heading', { name: 'Old plan' })).toBeInTheDocument()
      expect(within(dialog).getByTestId('md-viewer')).toHaveTextContent('keep this?')
      expect(within(dialog).getByText(/Alice ·/)).toBeInTheDocument()
      expect(api.post).not.toHaveBeenCalled()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('closes on Escape', async () => {
      renderTrash()
      await screen.findByText('Old plan')
      openPreview('Old plan')
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('says when the page is empty', async () => {
      renderTrash()
      await screen.findByText('Imported')
      const dialog = openPreview('Imported')
      expect(within(dialog).getByText('This page has no content.')).toBeInTheDocument()
      expect(within(dialog).getByText(/Deleted: —/)).toBeInTheDocument()
    })

    it('restores from the preview and closes it', async () => {
      api.post.mockResolvedValue({})
      renderTrash()
      await screen.findByText('Old plan')
      const dialog = openPreview('Old plan')
      api.get.mockResolvedValue({ data: { items: items.slice(1) } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(api.post).toHaveBeenCalledWith('/trash/aaaa1111/restore')
      await waitFor(() => expect(screen.queryByText('Old plan')).not.toBeInTheDocument())
    })

    it('keeps the preview open when the restore fails', async () => {
      api.post.mockRejectedValueOnce({ response: { data: { detail: 'No write access' } } })
      renderTrash()
      await screen.findByText('Old plan')
      const dialog = openPreview('Old plan')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }))
      expect(await screen.findByText('No write access')).toBeInTheDocument()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('purges from the preview after confirmation', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      api.delete.mockResolvedValue({})
      renderTrash()
      await screen.findByText('Old plan')
      const dialog = openPreview('Old plan')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete forever' }))
      await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/trash/aaaa1111'))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('hides permanent deletion from non-admins', async () => {
      authStore = { user: { id: 2, role: 'editor' } }
      renderTrash()
      await screen.findByText('Old plan')
      const dialog = openPreview('Old plan')
      expect(within(dialog).queryByRole('button', { name: 'Delete forever' })).not.toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeInTheDocument()
    })
  })

  describe('bulk actions', () => {
    const box = (title) => screen.getByRole('checkbox', { name: `Select ${title}` })
    const selectAll = () => screen.getByRole('checkbox', { name: 'Select all' })

    it('selects every trashed page and clears the selection', async () => {
      renderTrash()
      await screen.findByText('Old plan')
      expect(screen.getByText('3 pages')).toBeInTheDocument()
      fireEvent.click(selectAll())
      expect(screen.getByText('3 selected')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
      expect(box('Old plan')).not.toBeChecked()
      expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
    })

    it('restores the selected pages and refreshes the sidebar once', async () => {
      api.post.mockResolvedValue({})
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      fireEvent.click(box('Orphan'))
      api.get.mockResolvedValue({ data: { items: [items[1]] } })
      fireEvent.click(screen.getByRole('button', { name: 'Restore selected' }))

      await waitFor(() => expect(screen.queryByText('Old plan')).not.toBeInTheDocument())
      expect(api.post.mock.calls).toEqual([['/trash/aaaa1111/restore'], ['/trash/cccc3333/restore']])
      expect(pagesStore.fetchTree).toHaveBeenCalledTimes(1)
      expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
    })

    it('purges the selected pages after one confirmation that counts their subpages', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      api.delete.mockResolvedValue({})
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      fireEvent.click(box('Orphan'))
      fireEvent.click(screen.getByRole('button', { name: 'Delete selected forever' }))

      expect(confirm).toHaveBeenCalledTimes(1)
      expect(confirm).toHaveBeenCalledWith(
        'Permanently delete 2 pages and 2 subpages under them? This cannot be undone.',
      )
      await waitFor(() => expect(api.delete).toHaveBeenCalledTimes(2))
      expect(api.delete.mock.calls).toEqual([['/trash/aaaa1111'], ['/trash/cccc3333']])
      expect(pagesStore.fetchTree).not.toHaveBeenCalled()
    })

    it('words the purge confirmation for pages without subpages', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      fireEvent.click(screen.getByRole('button', { name: 'Delete selected forever' }))
      await waitFor(() => expect(confirm).toHaveBeenCalledWith('Permanently delete 1 page? This cannot be undone.'))
      expect(api.delete).not.toHaveBeenCalled()
    })

    it('lists the pages that failed and keeps them selected', async () => {
      api.post.mockImplementation((url) => (
        url === '/trash/bbbb2222/restore'
          ? Promise.reject({ response: { data: { detail: 'Only the creator can restore' } } })
          : Promise.resolve({})
      ))
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(selectAll())
      api.get.mockResolvedValue({ data: { items: [items[1]] } })
      fireEvent.click(screen.getByRole('button', { name: 'Restore selected' }))

      expect(await screen.findByText('Not restored (1/3):')).toBeInTheDocument()
      expect(screen.getByText('Imported — Only the creator can restore')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByText('Old plan')).not.toBeInTheDocument())
      expect(box('Imported')).toBeChecked()
      expect(pagesStore.fetchTree).toHaveBeenCalledTimes(1)
    })

    it('shows progress and locks the rows while working', async () => {
      const pending = []
      api.post.mockImplementation(() => new Promise((r) => pending.push(r)))
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      fireEvent.click(box('Imported'))
      fireEvent.click(screen.getByRole('button', { name: 'Restore selected' }))

      expect(await screen.findByRole('button', { name: 'Restoring 0/2…' })).toBeDisabled()
      expect(within(row('Orphan')).getByRole('button', { name: 'Restore' })).toBeDisabled()
      expect(box('Orphan')).toBeDisabled()
      pending.shift()({})
      expect(await screen.findByRole('button', { name: 'Restoring 1/2…' })).toBeInTheDocument()
      pending.shift()({})
      await waitFor(() => expect(box('Orphan')).toBeEnabled())
    })

    it('does not reselect a page that leaves the list and comes back', async () => {
      api.post.mockResolvedValue({})
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      fireEvent.click(box('Imported'))

      api.get.mockResolvedValue({ data: { items: items.slice(1) } })
      fireEvent.click(within(row('Old plan')).getByRole('button', { name: 'Restore' }))
      await waitFor(() => expect(screen.queryByText('Old plan')).not.toBeInTheDocument())
      expect(screen.getByText('1 selected')).toBeInTheDocument()

      // 這一頁之後又被刪進回收桶，下次重新讀取清單時回來了
      api.get.mockResolvedValue({ data: { items } })
      fireEvent.click(within(row('Orphan')).getByRole('button', { name: 'Restore' }))
      expect(await screen.findByText('Old plan')).toBeInTheDocument()
      expect(box('Old plan')).not.toBeChecked()
      expect(screen.getByText('1 selected')).toBeInTheDocument()
    })

    it('lets non-admins restore but not purge in bulk', async () => {
      authStore = { user: { id: 2, role: 'editor' } }
      renderTrash()
      await screen.findByText('Old plan')
      fireEvent.click(box('Old plan'))
      expect(screen.getByRole('button', { name: 'Restore selected' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Delete selected forever' })).not.toBeInTheDocument()
    })
  })
})
