import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import ConfirmHost from './ConfirmHost'
import { askConfirm } from '../lib/askConfirm'
import useUnsavedWarning from '../hooks/useUnsavedWarning'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('ConfirmHost', () => {
  it('asks in its own dialog with the labels the caller names, and resolves to the choice', async () => {
    const native = vi.spyOn(window, 'confirm')
    render(<ConfirmHost />)
    let answer
    act(() => { answer = askConfirm({ title: 'Delete "Notes"?', message: 'This cannot be undone.', confirmLabel: 'Delete', cancelLabel: 'Keep', variant: 'danger' }) })
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete "Notes"?')
    expect(screen.getByText('This cannot be undone.')).toBeInTheDocument()
    // A destructive question starts on the safe button.
    expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await expect(answer).resolves.toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(native).not.toHaveBeenCalled()
  })

  it('treats Escape and the cancel button as no, and shows queued questions one at a time', async () => {
    render(<ConfirmHost />)
    let first, second
    act(() => {
      first = askConfirm({ title: 'First?' })
      second = askConfirm({ title: 'Second?' })
    })
    expect(screen.getByRole('dialog')).toHaveTextContent('First?')
    fireEvent.keyDown(document, { key: 'Escape' })
    await expect(first).resolves.toBe(false)
    expect(screen.getByRole('dialog')).toHaveTextContent('Second?')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await expect(second).resolves.toBe(false)
  })

  it('answers no for anything still open when the host goes away', async () => {
    const { unmount } = render(<ConfirmHost />)
    let answer
    act(() => { answer = askConfirm({ title: 'Still there?' }) })
    unmount()
    await expect(answer).resolves.toBe(false)
  })

  it('falls back to the browser box when no host is mounted', async () => {
    const native = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await expect(askConfirm({ title: 'T', message: 'M' })).resolves.toBe(true)
    expect(native).toHaveBeenCalledWith('T\n\nM')
  })

  it('asks before following a link away from unsaved edits, with buttons that say what they do', async () => {
    function Dirty() {
      useUnsavedWarning(true, 'You have unsaved changes.')
      return null
    }
    render(<><Dirty /><ConfirmHost /></>)
    let followed = 0
    const swallow = (e) => { if (e.target.tagName === 'A') { followed += 1; e.preventDefault() } }
    document.addEventListener('click', swallow)
    const a = document.createElement('a')
    a.setAttribute('href', '/page/other')
    document.body.appendChild(a)
    fireEvent.click(a)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('You have unsaved changes.')
    expect(followed).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(followed).toBe(0)
    fireEvent.click(a)
    fireEvent.click(await screen.findByRole('button', { name: 'Discard and leave' }))
    await waitFor(() => expect(followed).toBe(1))
    document.removeEventListener('click', swallow)
  })
})
