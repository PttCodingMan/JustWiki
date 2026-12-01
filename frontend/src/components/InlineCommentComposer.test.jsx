import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import InlineCommentComposer from './InlineCommentComposer'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: { users: [], groups: [] } })) },
}))

const anchor = { quote: 'port 8080', prefix: 'The default ', suffix: ' is used' }
const selection = { anchor, rect: { top: 300, bottom: 320, left: 100, right: 200, width: 100, height: 20 } }

function renderComposer(props = {}) {
  const onPost = props.onPost || vi.fn(() => Promise.resolve({ id: 5 }))
  const utils = render(<InlineCommentComposer selection={selection} pageSlug="pg" onPost={onPost} {...props} />)
  return { ...utils, onPost }
}

const openComposer = () => fireEvent.click(screen.getByRole('button', { name: 'Comment on selection' }))

describe('InlineCommentComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders nothing without a selection', () => {
    renderComposer({ selection: null })
    expect(screen.queryByRole('button', { name: 'Comment on selection' })).toBeNull()
  })

  it('keeps the selection when the button is pressed', () => {
    renderComposer()
    const button = screen.getByRole('button', { name: 'Comment on selection' })
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
  })

  it('labels the comment box', () => {
    renderComposer()
    openComposer()
    expect(screen.getByRole('textbox', { name: 'Comment on selection' })).toBeInTheDocument()
  })

  it('opens above a selection near the bottom of the window', () => {
    const low = { anchor, rect: { ...selection.rect, top: window.innerHeight - 40, bottom: window.innerHeight - 20 } }
    renderComposer({ selection: low })
    openComposer()
    expect(screen.getByRole('dialog')).toHaveClass('is-above')
  })

  it('opens below a selection with room underneath', () => {
    renderComposer({ selection: { anchor, rect: { ...selection.rect, top: 100, bottom: 120 } } })
    openComposer()
    expect(screen.getByRole('dialog')).not.toHaveClass('is-above')
  })

  it('follows the passage when the page scrolls', () => {
    let top = 300
    const range = { getBoundingClientRect: () => ({ top, bottom: top + 20, left: 100, right: 200, width: 100, height: 20 }) }
    renderComposer({ selection: { ...selection, range } })
    openComposer()
    const dialog = screen.getByRole('dialog')
    expect(dialog.style.top).toBe('330px')
    top = 120
    act(() => { document.dispatchEvent(new Event('scroll')) })
    expect(dialog.style.top).toBe('150px')
  })

  it('opens a composer that shows the quote', () => {
    renderComposer()
    openComposer()
    expect(screen.getByRole('dialog', { name: 'Comment on selection' })).toBeInTheDocument()
    expect(screen.getByText('port 8080')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Comment on this passage...')).toHaveFocus()
  })

  it('stays open after the page selection goes away', () => {
    const { rerender, onPost } = renderComposer()
    openComposer()
    rerender(<InlineCommentComposer selection={null} pageSlug="pg" onPost={onPost} />)
    expect(screen.getByRole('dialog', { name: 'Comment on selection' })).toBeInTheDocument()
  })

  it('posts the comment with its anchor and closes', async () => {
    const { onPost } = renderComposer()
    openComposer()
    fireEvent.change(screen.getByPlaceholderText('Comment on this passage...'), { target: { value: ' Should be 8000 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    await waitFor(() => expect(onPost).toHaveBeenCalledWith('Should be 8000', anchor))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('does not post an empty comment', () => {
    const { onPost } = renderComposer()
    openComposer()
    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled()
    expect(onPost).not.toHaveBeenCalled()
  })

  it('keeps the draft and explains a failed post', async () => {
    renderComposer({ onPost: vi.fn(() => Promise.reject(new Error('nope'))) })
    openComposer()
    fireEvent.change(screen.getByPlaceholderText('Comment on this passage...'), { target: { value: 'Draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not post your comment')
    expect(screen.getByPlaceholderText('Comment on this passage...')).toHaveValue('Draft')
  })

  it('closes on Escape and on Cancel', () => {
    renderComposer()
    openComposer()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    openComposer()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
