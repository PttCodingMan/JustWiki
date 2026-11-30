import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import MindmapBlockModal from './MindmapBlockModal'

function previewTexts() {
  return [...document.querySelectorAll('svg[role="img"] text')].map((el) => el.textContent)
}

function renderModal(props = {}) {
  const handlers = { onSave: vi.fn(), onClose: vi.fn() }
  render(
    <MindmapBlockModal open initial={{ content: '# Root\n## A', layout: 'rl' }} isNew={false} {...handlers} {...props} />,
  )
  return handlers
}

const source = () => screen.getByRole('textbox', { name: 'Mindmap source' })

describe('MindmapBlockModal', () => {
  it('renders nothing while closed', () => {
    render(<MindmapBlockModal open={false} initial={{ content: '# A', layout: 'lr' }} onSave={vi.fn()} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('starts from the block being edited and previews it', () => {
    renderModal()
    expect(screen.getByRole('heading', { name: 'Edit mindmap' })).toBeInTheDocument()
    expect(source()).toHaveValue('# Root\n## A')
    expect(screen.getByRole('button', { name: 'Layout' })).toHaveTextContent('Right to left')
    expect(previewTexts()).toEqual(['Root', 'A'])
  })

  it('titles itself as an insert for a new block', () => {
    renderModal({ isNew: true })
    expect(screen.getByRole('heading', { name: 'Insert mindmap' })).toBeInTheDocument()
  })

  it('updates the preview while typing', () => {
    renderModal()
    fireEvent.change(source(), { target: { value: '# Root\n## A\n## B' } })
    expect(previewTexts()).toEqual(['Root', 'A', 'B'])
  })

  it('saves the edited source and the picked layout', () => {
    const { onSave, onClose } = renderModal()
    fireEvent.change(source(), { target: { value: '# New\n## Leaf' } })
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }))
    fireEvent.click(screen.getAllByText('Radial').at(-1).closest('button'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ content: '# New\n## Leaf', layout: 'radial' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('cannot save an empty mindmap', () => {
    const { onSave } = renderModal()
    fireEvent.change(source(), { target: { value: '   ' } })
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    fireEvent.click(save)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('cancels without saving', () => {
    const { onSave, onClose } = renderModal()
    fireEvent.change(source(), { target: { value: '# Changed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('reloads its fields when reopened for another block', () => {
    const props = { onSave: vi.fn(), onClose: vi.fn(), isNew: false }
    const { rerender } = render(<MindmapBlockModal open initial={{ content: '# One', layout: 'lr' }} {...props} />)
    fireEvent.change(source(), { target: { value: '# Typed' } })
    rerender(<MindmapBlockModal open={false} initial={{ content: '# One', layout: 'lr' }} {...props} />)
    rerender(<MindmapBlockModal open initial={{ content: '# Two', layout: 'radial' }} {...props} />)
    expect(source()).toHaveValue('# Two')
    expect(screen.getByRole('button', { name: 'Layout' })).toHaveTextContent('Radial')
  })
})
