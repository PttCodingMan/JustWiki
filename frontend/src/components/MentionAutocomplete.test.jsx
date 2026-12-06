import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import MentionAutocomplete from './MentionAutocomplete'
import api from '../api/client'

vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

const candidates = {
  users: [
    { username: 'alice', display_name: 'Alice A' },
    { username: 'albert', display_name: '' },
  ],
  groups: [{ name: 'admins', description: 'The admins' }],
}

function Harness({ onSubmit, pageSlug = 'pg1', initial = '', ...rest }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <MentionAutocomplete
        value={value}
        onChange={setValue}
        onSubmit={onSubmit}
        pageSlug={pageSlug}
        placeholder="Write"
        {...rest}
      />
      <output data-testid="value">{value}</output>
    </>
  )
}

const textarea = () => screen.getByPlaceholderText('Write')
const type = (value, caret = value.length) =>
  fireEvent.change(textarea(), { target: { value, selectionStart: caret, selectionEnd: caret } })

describe('MentionAutocomplete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.get.mockResolvedValue({ data: candidates })
  })

  it('fetches users for "@query" and shows them', async () => {
    render(<Harness />)
    type('hi @al')
    expect(api.get).toHaveBeenCalledWith('/users/mentionable', { params: { page_slug: 'pg1', q: 'al' } })
    expect(await screen.findByText('@alice')).toBeInTheDocument()
    expect(screen.getByText('Alice A')).toBeInTheDocument()
    expect(screen.getByText('@albert')).toBeInTheDocument()
    expect(screen.queryByText('@@admins')).toBeNull()
  })

  it('keeps the menu open through a dotted name', async () => {
    render(<Harness />)
    type('hi @john.d')
    expect(api.get).toHaveBeenCalledWith('/users/mentionable', { params: { page_slug: 'pg1', q: 'john.d' } })
    expect(await screen.findByText('@alice')).toBeInTheDocument()
  })

  it('fetches groups for "@@query"', async () => {
    render(<Harness />)
    type('@@ad')
    expect(await screen.findByText('@@admins')).toBeInTheDocument()
    expect(screen.getByText('The admins')).toBeInTheDocument()
    expect(screen.queryByText('@alice')).toBeNull()
  })

  it('shows an empty state when nothing matches', async () => {
    api.get.mockResolvedValue({ data: {} })
    render(<Harness />)
    type('@zz')
    expect(await screen.findByText('No matches')).toBeInTheDocument()
  })

  it('does not trigger inside words, emails, paths, or without a page slug', () => {
    const { unmount } = render(<Harness />)
    type('mail me@al')
    type('see /@al')
    type('@_x')
    type('plain text')
    expect(api.get).not.toHaveBeenCalled()
    unmount()
    render(<Harness pageSlug={null} />)
    type('@al')
    expect(api.get).not.toHaveBeenCalled()
  })

  it('keyboard-navigates and inserts the selected mention with Enter', async () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    type('hi @al')
    await screen.findByText('@alice')
    const items = () => document.querySelectorAll('.wikilink-menu-item')
    expect(items()[0]).toHaveClass('active')
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' }) // clamped at the end
    expect(items()[1]).toHaveClass('active')
    fireEvent.keyDown(textarea(), { key: 'ArrowUp' })
    fireEvent.keyDown(textarea(), { key: 'ArrowUp' }) // clamped at the start
    expect(items()[0]).toHaveClass('active')
    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(screen.getByTestId('value').textContent).toBe('hi @albert ')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(document.querySelector('.mention-menu')).toBeNull()
  })

  it('inserts a group mention with Tab and keeps the text after the caret', async () => {
    render(<Harness />)
    type('x @@ad tail', 6)
    await screen.findByText('@@admins')
    fireEvent.keyDown(textarea(), { key: 'Tab' })
    expect(screen.getByTestId('value').textContent).toBe('x @@admins  tail')
  })

  it('restores focus and caret after inserting', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(); return 1 })
    render(<Harness />)
    type('@al')
    await screen.findByText('@alice')
    fireEvent.mouseDown(screen.getByText('@alice').closest('.wikilink-menu-item'))
    expect(screen.getByTestId('value').textContent).toBe('@alice ')
    expect(document.activeElement).toBe(textarea())
    expect(textarea().selectionStart).toBe('@alice '.length)
    raf.mockRestore()
  })

  it('highlights an item on hover', async () => {
    render(<Harness />)
    type('@al')
    await screen.findByText('@albert')
    const second = screen.getByText('@albert').closest('.wikilink-menu-item')
    fireEvent.mouseEnter(second)
    expect(second).toHaveClass('active')
  })

  it('closes on Escape, then Ctrl+Enter submits', async () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    type('@al')
    await screen.findByText('@alice')
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(document.querySelector('.mention-menu')).toBeNull()
    fireEvent.keyDown(textarea(), { key: 'Enter', ctrlKey: true })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(textarea(), { key: 'Enter', metaKey: true })
    expect(onSubmit).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('closes the menu shortly after blur', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<Harness />)
      type('@al')
      await screen.findByText('@alice')
      fireEvent.blur(textarea())
      expect(document.querySelector('.mention-menu')).not.toBeNull()
      act(() => { vi.advanceTimersByTime(200) })
      expect(document.querySelector('.mention-menu')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-evaluates the trigger when the caret moves', async () => {
    render(<Harness initial="@al and more" />)
    // React synthesises onSelect from focus + mouse-up on the active element.
    const ta = textarea()
    ta.focus()
    ta.setSelectionRange(3, 3)
    fireEvent.mouseUp(ta)
    expect(await screen.findByText('@alice')).toBeInTheDocument()
    ta.setSelectionRange(12, 12)
    fireEvent.mouseUp(ta)
    expect(document.querySelector('.mention-menu')).toBeNull()
  })

  it('ignores stale responses from an earlier query', async () => {
    let resolveFirst
    api.get
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockResolvedValueOnce({ data: { users: [{ username: 'bob' }] } })
    render(<Harness />)
    type('@a')
    type('@b')
    expect(await screen.findByText('@bob')).toBeInTheDocument()
    await act(async () => resolveFirst({ data: candidates }))
    expect(screen.queryByText('@alice')).toBeNull()
  })

  it('swallows fetch errors', async () => {
    api.get.mockRejectedValue(new Error('down'))
    render(<Harness />)
    type('@al')
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(await screen.findByText('No matches')).toBeInTheDocument()
  })

  it('uses an external textarea ref and forwards textarea props', () => {
    const ref = { current: null }
    render(<Harness textareaRef={ref} rows={5} disabled className="cls" />)
    expect(ref.current).toBe(textarea())
    expect(textarea()).toHaveAttribute('rows', '5')
    expect(textarea()).toBeDisabled()
    expect(textarea()).toHaveClass('cls')
  })
})
