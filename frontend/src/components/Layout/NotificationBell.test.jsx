import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import NotificationBell from './NotificationBell'
import api from '../../api/client'
import useNotifications from '../../store/useNotifications'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

const T = '2026-05-01T10:00:00Z'
const items = [
  { id: 1, event: 'page.updated', actor_name: 'Ann', page_title: 'Doc', page_slug: 'doc1', created_at: T, read_at: null },
  { id: 2, event: 'page.created', actor_name: null, page_title: 'New', page_slug: 'new1', created_at: T, read_at: T },
  { id: 3, event: 'page.deleted', actor_name: 'Bo', page_title: null, page_slug: null, created_at: T, read_at: null },
  { id: 4, event: 'page.review_due', page_title: 'Old', page_slug: 'old1', created_at: T, read_at: T },
  { id: 5, event: 'custom.thing', page_title: 'X', page_slug: 'x1', created_at: T, read_at: T },
  { id: 6, event: 'page.thanked', actor_name: 'Cy', page_title: 'Guide', page_slug: 'g1', created_at: T, read_at: null },
]

function Location() {
  return <div data-testid="loc">{useLocation().pathname}</div>
}

function renderBell() {
  return render(
    <MemoryRouter initialEntries={['/home']}>
      <span>outside</span>
      <NotificationBell />
      <Location />
    </MemoryRouter>,
  )
}

const bell = () => screen.getByRole('button', { name: 'Notifications' })

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useNotifications.setState({ items: [], unreadCount: 0 })
    api.get.mockResolvedValue({ data: { items, unread_count: 2 } })
    api.post.mockResolvedValue({})
  })

  it('shows the unread badge, capped at 99+', () => {
    useNotifications.setState({ unreadCount: 5 })
    const { unmount } = renderBell()
    expect(bell()).toHaveTextContent('5')
    unmount()
    useNotifications.setState({ unreadCount: 150 })
    renderBell()
    expect(bell()).toHaveTextContent('99+')
  })

  it('hides the badge with no unread items', () => {
    renderBell()
    expect(bell()).toHaveTextContent('')
  })

  it('fetches on open and labels each event type', async () => {
    renderBell()
    fireEvent.click(bell())
    await screen.findByText('Ann updated “Doc”')
    expect(api.get).toHaveBeenCalledWith('/notifications', { params: { unread_only: false } })
    expect(screen.getByText('Someone created “New”')).toBeInTheDocument()
    expect(screen.getByText('Bo deleted')).toBeInTheDocument()
    expect(screen.getByText('Time to review “Old”')).toBeInTheDocument()
    expect(screen.getByText('custom.thing “X”')).toBeInTheDocument()
    expect(screen.getByText('Cy thanked you for “Guide”')).toBeInTheDocument()
    expect(bell()).toHaveAttribute('aria-expanded', 'true')
  })

  it('closes without refetching when toggled again', async () => {
    renderBell()
    fireEvent.click(bell())
    await screen.findByText('Notifications', { selector: 'div' })
    fireEvent.click(bell())
    await waitFor(() => expect(bell()).toHaveAttribute('aria-expanded', 'false'))
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('shows an empty state', async () => {
    api.get.mockResolvedValue({ data: { items: [], unread_count: 0 } })
    renderBell()
    fireEvent.click(bell())
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument()
    expect(screen.queryByText('Mark all read')).toBeNull()
  })

  it('marks everything read', async () => {
    renderBell()
    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Mark all read'))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/notifications/read-all'))
    await waitFor(() => expect(screen.queryByText('Mark all read')).toBeNull())
  })

  it('marks an unread item read and navigates to its page', async () => {
    renderBell()
    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Ann updated “Doc”'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/page/doc1'))
    expect(api.post).toHaveBeenCalledWith('/notifications/1/read')
    expect(screen.queryByText('Ann updated “Doc”')).toBeNull()
  })

  it('still opens the page when marking it read fails', async () => {
    api.post.mockRejectedValue(new Error('down'))
    renderBell()
    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Ann updated “Doc”'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/page/doc1'))
    expect(screen.queryByText('Ann updated “Doc”')).toBeNull()
  })

  it('keeps items unread when mark-all-read fails', async () => {
    api.post.mockRejectedValue(new Error('down'))
    renderBell()
    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Mark all read'))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/notifications/read-all'))
    expect(screen.getByText('Mark all read')).toBeInTheDocument()
  })

  it('does not re-mark read items, and stays put for items without a page', async () => {
    renderBell()
    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Someone created “New”'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/page/new1'))
    expect(api.post).not.toHaveBeenCalled()

    fireEvent.click(bell())
    fireEvent.click(await screen.findByText('Bo deleted'))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/notifications/3/read'))
    expect(screen.getByTestId('loc')).toHaveTextContent('/page/new1')
  })

  it('closes on outside mousedown only', async () => {
    renderBell()
    // 外部點擊的監聽器在 useDismiss 的 effect 裡才掛上；在 act 外開選單時，
    // findByText 可能在 effect 跑之前就回來，負載高時 mouseDown 會落空。
    await act(async () => {
      fireEvent.click(bell())
    })
    expect(screen.getByText('Ann updated “Doc”')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('Ann updated “Doc”'))
    expect(screen.getByText('Ann updated “Doc”')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('outside'))
    expect(screen.queryByText('Ann updated “Doc”')).toBeNull()
  })
})
