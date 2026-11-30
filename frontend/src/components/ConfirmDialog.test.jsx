import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ConfirmDialog from './ConfirmDialog'

describe('ConfirmDialog', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<ConfirmDialog open={false} title="Hi" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders title, description and default translated labels', () => {
    render(<ConfirmDialog open title="Delete?" description="Gone forever" />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Delete?')).toBeInTheDocument()
    expect(screen.getByText('Gone forever')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm' })).toHaveClass('btn-primary')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('uses custom labels and the danger variant', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        open
        title="Purge"
        confirmLabel="Purge it"
        cancelLabel="Keep"
        variant="danger"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    const confirm = screen.getByRole('button', { name: 'Purge it' })
    expect(confirm).toHaveClass('bg-red-600')
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('cancels on Escape and on backdrop mousedown, but not inside the panel', () => {
    const onCancel = vi.fn()
    render(<ConfirmDialog open title="T" onCancel={onCancel} />)
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(onCancel).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)

    fireEvent.mouseDown(screen.getByText('T'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('stops listening for Escape once closed', () => {
    const onCancel = vi.fn()
    const { rerender } = render(<ConfirmDialog open title="T" onCancel={onCancel} />)
    rerender(<ConfirmDialog open={false} title="T" onCancel={onCancel} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
  })
})
