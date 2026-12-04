import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Comments from './Comments'
import api from '../api/client'
import useAuth from '../store/useAuth'
import useComments from '../store/useComments'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

const T0 = '2026-01-01T10:00:00Z'
const mine = { id: 1, user_id: 7, username: 'me', display_name: 'Me Myself', content: 'Hello @bob\nline2', created_at: T0, updated_at: T0 }
const theirs = { id: 2, user_id: 8, username: 'other', display_name: '', content: '<b>raw</b>', created_at: T0, updated_at: '2026-01-02T10:00:00Z' }
const orphan = { id: 3, user_id: 9, username: null, display_name: null, content: 'ghost', created_at: T0, updated_at: T0 }

let listing
function mockApi() {
  api.get.mockImplementation((url) => {
    // A fresh array per response, like the real API.
    if (url.endsWith('/comments')) {
      return Promise.resolve({ data: listing.comments ? { ...listing, comments: [...listing.comments] } : listing })
    }
    if (url === '/users/mentionable') return Promise.resolve({ data: { users: [], groups: [] } })
    return Promise.reject(new Error(`unexpected ${url}`))
  })
}

function renderComments(slug = 'pg', props = {}) {
  return render(
    <MemoryRouter>
      <Comments slug={slug} canWrite {...props} />
    </MemoryRouter>,
  )
}

const composer = () => screen.getByPlaceholderText('Write a comment...')
const item = (text) => screen.getByText(text).closest('.flex.gap-3\\.5')

describe('Comments', () => {
  beforeEach(() => {
    EventSource.instances.length = 0
    vi.clearAllMocks()
    vi.restoreAllMocks()
    useComments.setState(useComments.getInitialState())
    Element.prototype.scrollIntoView = vi.fn()
    listing = { comments: [mine, theirs, orphan], total: 3 }
    mockApi()
    useAuth.setState({ user: { id: 7, role: 'editor', username: 'me' } })
  })

  it('shows a loading state, then the thread with count', async () => {
    renderComments()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(await screen.findByText('Discussion (3)')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/pages/pg/comments', { params: { per_page: 200 } })
    // Author links, plain fallback, edited marker, avatar initials.
    expect(screen.getByRole('link', { name: 'Me Myself' })).toHaveAttribute('href', '/u/me')
    expect(screen.getByRole('link', { name: 'other' })).toHaveAttribute('href', '/u/other')
    expect(screen.getAllByText('?').length).toBeGreaterThan(0)
    expect(screen.getAllByText('(edited)')).toHaveLength(1)
    expect(screen.getByText('M')).toBeInTheDocument()
  })

  it('renders mentions as links and escapes raw HTML in comment bodies', async () => {
    const { container } = renderComments()
    await screen.findByText('Discussion (3)')
    const mention = container.querySelector('a.mention-user')
    expect(mention).toHaveAttribute('href', '/u/bob')
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>raw</b>')).toBeInTheDocument()
  })

  it('shows the plain title when there are no comments and tolerates a failed load', async () => {
    api.get.mockRejectedValue(new Error('boom'))
    renderComments()
    expect(await screen.findByText('Discussion')).toBeInTheDocument()
    expect(screen.queryByText('Loading...')).toBeNull()
  })

  it('handles an empty payload', async () => {
    listing = {}
    renderComments()
    expect(await screen.findByText('Discussion')).toBeInTheDocument()
  })

  it('only offers edit to the owner and delete to owner or admin', async () => {
    renderComments()
    await screen.findByText('Discussion (3)')
    expect(within(item('Me Myself')).getByText('Edit')).toBeInTheDocument()
    expect(within(item('Me Myself')).getByText('Delete')).toBeInTheDocument()
    expect(within(item('other')).queryByText('Delete')).toBeNull()
  })

  it('lets an admin delete others’ comments but not edit them', async () => {
    useAuth.setState({ user: { id: 99, role: 'admin' } })
    renderComments()
    await screen.findByText('Discussion (3)')
    expect(within(item('other')).getByText('Delete')).toBeInTheDocument()
    expect(within(item('other')).queryByText('Edit')).toBeNull()
  })

  it('posts a new comment, clears the draft and reloads', async () => {
    api.post.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Discussion (3)')
    const post = screen.getByRole('button', { name: 'Comment' })
    expect(post).toBeDisabled()
    fireEvent.change(composer(), { target: { value: '  new thought  ' } })
    expect(post).toBeEnabled()
    listing = { comments: [mine], total: 1 }
    fireEvent.click(post)
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pages/pg/comments', { content: 'new thought' }))
    expect(await screen.findByText('Discussion (1)')).toBeInTheDocument()
    expect(composer()).toHaveValue('')
  })

  it('submits via Ctrl+Enter from the composer', async () => {
    api.post.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.change(composer(), { target: { value: 'quick' } })
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pages/pg/comments', { content: 'quick' }))
  })

  it('ignores a blank submit', async () => {
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.change(composer(), { target: { value: '   ' } })
    fireEvent.submit(composer().closest('form'))
    expect(api.post).not.toHaveBeenCalled()
  })

  it('keeps the draft and shows an alert when posting fails', async () => {
    api.post.mockRejectedValue(new Error('nope'))
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.change(composer(), { target: { value: 'draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not post your comment')
    expect(composer()).toHaveValue('draft')
  })

  it('hides the composer for anonymous guests', async () => {
    useAuth.setState({ user: { id: null, role: 'viewer', anonymous: true } })
    renderComments()
    expect(await screen.findByText('Sign in to join the discussion.')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Write a comment...')).toBeNull()
  })

  it('deletes after confirmation and reloads', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockResolvedValue({})
    renderComments()
    await screen.findByText('Discussion (3)')
    listing = { comments: [theirs, orphan], total: 2 }
    fireEvent.click(within(item('Me Myself')).getByText('Delete'))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/pages/pg/comments/1'))
    expect(await screen.findByText('Discussion (2)')).toBeInTheDocument()
  })

  it('does nothing when deletion is not confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.click(within(item('Me Myself')).getByText('Delete'))
    expect(api.delete).not.toHaveBeenCalled()
  })

  it('reports a failed deletion', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockRejectedValue(new Error('x'))
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.click(within(item('Me Myself')).getByText('Delete'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete the comment')
  })

  it('edits a comment and saves the trimmed content', async () => {
    api.put.mockResolvedValue({})
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.click(within(item('Me Myself')).getByText('Edit'))
    const editor = within(item('Me Myself')).getByRole('textbox')
    expect(editor).toHaveValue('Hello @bob\nline2')
    fireEvent.change(editor, { target: { value: '  updated  ' } })
    fireEvent.click(within(item('Me Myself')).getByText('Save'))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/pages/pg/comments/1', { content: 'updated' }))
    await waitFor(() => expect(within(item('Me Myself')).queryByText('Save')).toBeNull())
  })

  it('does not save an empty edit and can cancel back to the original', async () => {
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.click(within(item('Me Myself')).getByText('Edit'))
    const editor = within(item('Me Myself')).getByRole('textbox')
    fireEvent.change(editor, { target: { value: '   ' } })
    fireEvent.click(within(item('Me Myself')).getByText('Save'))
    expect(api.put).not.toHaveBeenCalled()
    fireEvent.click(within(item('Me Myself')).getByText('Cancel'))
    expect(within(item('Me Myself')).queryByRole('textbox')).toBeNull()
    fireEvent.click(within(item('Me Myself')).getByText('Edit'))
    expect(within(item('Me Myself')).getByRole('textbox')).toHaveValue('Hello @bob\nline2')
  })

  it('keeps edit mode open when the update fails', async () => {
    api.put.mockRejectedValue(new Error('x'))
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.click(within(item('Me Myself')).getByText('Edit'))
    fireEvent.change(within(item('Me Myself')).getByRole('textbox'), { target: { value: 'v2' } })
    fireEvent.click(within(item('Me Myself')).getByText('Save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your edit')
    expect(within(item('Me Myself')).getByRole('textbox')).toHaveValue('v2')
  })

  it('reloads when the slug changes', async () => {
    const { rerender } = renderComments('a')
    await screen.findByText('Discussion (3)')
    listing = { comments: [], total: 0 }
    rerender(
      <MemoryRouter>
        <Comments slug="b" />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Discussion')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/pages/b/comments', { params: { per_page: 200 } })
  })

  it('shows a comment someone else just posted, leaving the draft alone', async () => {
    renderComments()
    await screen.findByText('Discussion (3)')
    fireEvent.change(composer(), { target: { value: 'half-written' } })

    const fresh = { ...theirs, id: 4, content: 'Posted elsewhere', updated_at: T0 }
    listing = { comments: [mine, theirs, orphan, fresh], total: 4 }
    const [stream] = EventSource.open().filter((s) => s.url === '/api/pages/pg/comments/events')
    await act(async () => { stream.emit('changed') })

    expect(await screen.findByText('Posted elsewhere')).toBeInTheDocument()
    expect(screen.getByText('Discussion (4)')).toBeInTheDocument()
    expect(composer()).toHaveValue('half-written')
  })
})

describe('Comment threads', () => {
  const anchor = { quote: 'port 8080', prefix: 'The default ', suffix: ' is used' }
  const root = { ...mine, id: 10, content: 'Should this be 8000?', anchor, parent_id: null, resolved_at: null }
  const reply = { ...theirs, id: 11, content: 'Yes, fixed it', updated_at: T0, parent_id: 10, anchor: null }
  const done = {
    ...theirs, id: 12, content: 'Typo in the title', updated_at: T0, parent_id: null, anchor: null,
    resolved_at: T0, resolved_by_name: 'Me Myself',
  }
  const thread = (id) => document.querySelector(`[data-thread-id="${id}"]`)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    useComments.setState(useComments.getInitialState())
    Element.prototype.scrollIntoView = vi.fn()
    listing = { comments: [root, reply, done], total: 3 }
    mockApi()
    useAuth.setState({ user: { id: 7, role: 'editor', username: 'me' } })
  })

  it('shows replies inside their thread', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    expect(within(thread(10)).getByText('Yes, fixed it')).toBeInTheDocument()
  })

  it('shows the quoted passage and jumps to it in the page', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    act(() => useComments.getState().setPlaced([10]))
    fireEvent.click(within(thread(10)).getByRole('button', { name: /port 8080/ }))
    expect(useComments.getState().focusRequest).toEqual({ id: 10, target: 'quote' })
  })

  it('says so when the quoted passage is no longer in the page', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    expect(within(thread(10)).getByText('The quoted text is no longer on the page')).toBeInTheDocument()
    expect(within(thread(10)).getByRole('button', { name: /port 8080/ })).toBeDisabled()
  })

  it('shows a resolved thread’s quote without claiming it left the page', async () => {
    listing = { comments: [{ ...done, anchor }], total: 1 }
    renderComments()
    fireEvent.click(await screen.findByRole('button', { name: 'Show 1 resolved thread' }))
    expect(within(thread(12)).getByText('port 8080')).toBeInTheDocument()
    expect(within(thread(12)).queryByText('The quoted text is no longer on the page')).toBeNull()
  })

  it('posts a reply to the thread', async () => {
    api.post.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Reply' }))
    fireEvent.change(within(thread(10)).getByPlaceholderText('Write a reply...'), { target: { value: ' Thanks ' } })
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Post reply' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pages/pg/comments', { content: 'Thanks', parent_id: 10 }))
    await waitFor(() => expect(within(thread(10)).queryByPlaceholderText('Write a reply...')).toBeNull())
  })

  it('labels the reply box', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Reply' }))
    expect(within(thread(10)).getByRole('textbox', { name: 'Reply' })).toBeInTheDocument()
  })

  it('shows a failed reply under the reply box and keeps the draft', async () => {
    api.post.mockRejectedValue(new Error('nope'))
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Reply' }))
    const box = within(thread(10)).getByRole('textbox', { name: 'Reply' })
    fireEvent.change(box, { target: { value: 'Thanks' } })
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Post reply' }))
    const alert = await within(thread(10)).findByRole('alert')
    expect(alert).toHaveTextContent('Could not post your comment')
    expect(box).toHaveValue('Thanks')
    expect(box).toHaveAttribute('aria-describedby', alert.id)
  })

  it('stamps a thread with motion only when it was just resolved', async () => {
    api.post.mockImplementation(async () => {
      listing = { comments: [{ ...root, resolved_at: T0, resolved_by_name: 'Me Myself' }, reply, done], total: 3 }
      return { data: {} }
    })
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Resolve' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Show 2 resolved threads' }))
    expect(within(thread(10)).getByText('Resolved')).toHaveClass('is-fresh')
    expect(within(thread(12)).getByText('Resolved')).not.toHaveClass('is-fresh')
  })

  it('resolves a thread', async () => {
    api.post.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pages/pg/comments/10/resolve'))
  })

  it('folds resolved threads away until asked', async () => {
    api.delete.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Should this be 8000?')
    expect(screen.queryByText('Typo in the title')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 resolved thread' }))
    expect(within(thread(12)).getByText('Resolved')).toBeInTheDocument()
    expect(within(thread(12)).getByText('Resolved by Me Myself')).toBeInTheDocument()
    expect(within(thread(12)).queryByRole('button', { name: 'Reply' })).toBeNull()
    fireEvent.click(within(thread(12)).getByRole('button', { name: 'Reopen' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/pages/pg/comments/12/resolve'))
  })

  it('offers no reply or resolve to readers who cannot write', async () => {
    renderComments('pg', { canWrite: false })
    await screen.findByText('Should this be 8000?')
    expect(within(thread(10)).queryByRole('button', { name: 'Reply' })).toBeNull()
    expect(within(thread(10)).queryByRole('button', { name: 'Resolve' })).toBeNull()
  })

  it('scrolls to a thread when its quote is clicked in the page', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    act(() => useComments.getState().focus(10, 'thread'))
    await waitFor(() => expect(thread(10).scrollIntoView).toHaveBeenCalled())
    expect(thread(10)).toHaveClass('is-flashing')
  })

  it('handles a focus request once, not again when the list reloads', async () => {
    api.post.mockResolvedValue({ data: {} })
    renderComments()
    await screen.findByText('Should this be 8000?')
    act(() => useComments.getState().focus(12, 'thread'))
    fireEvent.click(await screen.findByRole('button', { name: 'Hide resolved threads' }))
    expect(screen.queryByText('Typo in the title')).toBeNull()
    fireEvent.click(within(thread(10)).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(screen.queryByText('Typo in the title')).toBeNull()
  })

  it('opens the resolved list to reach a resolved thread', async () => {
    renderComments()
    await screen.findByText('Should this be 8000?')
    act(() => useComments.getState().focus(12, 'thread'))
    expect(await screen.findByText('Typo in the title')).toBeInTheDocument()
  })

  it('warns that deleting a thread removes its replies', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderComments()
    await screen.findByText('Should this be 8000?')
    fireEvent.click(within(item('Should this be 8000?')).getByText('Delete'))
    expect(confirm).toHaveBeenCalledWith('Delete this comment and its replies?')
  })
})
