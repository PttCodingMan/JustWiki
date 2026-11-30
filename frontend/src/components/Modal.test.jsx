import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import Modal from './Modal'

describe('Modal', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<Modal open={false}>Body</Modal>)
    expect(container).toBeEmptyDOMElement()
  })

  it('closes on Escape and backdrop mousedown, not inside the panel', () => {
    const onClose = vi.fn()
    render(<Modal onClose={onClose} aria-label="Dialog">Body</Modal>)
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Dialog')
    fireEvent.mouseDown(screen.getByText('Body'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByRole('dialog'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('cannot be dismissed without onClose', () => {
    render(<Modal>Body</Modal>)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Body')).toBeInTheDocument()
  })
})
