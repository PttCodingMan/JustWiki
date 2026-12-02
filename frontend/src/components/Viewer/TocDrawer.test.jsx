import { describe, it, expect, vi, afterEach } from 'vitest'
import { render as rtlRender, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TocDrawer from './TocDrawer'

const render = (ui) => rtlRender(ui, { wrapper: MemoryRouter })

const headings = [{ id: 'intro', text: 'Intro', level: 2 }]

describe('TocDrawer', () => {
  afterEach(() => {
    document.body.style.overflow = ''
  })

  it('renders nothing without headings', () => {
    const { container } = render(<TocDrawer headings={[]} open onOpen={() => {}} onClose={() => {}} />)
    expect(container).toBeEmptyDOMElement()
    const { container: c2 } = render(<TocDrawer open={false} onOpen={() => {}} onClose={() => {}} />)
    expect(c2).toBeEmptyDOMElement()
  })

  it('shows only the FAB while closed and opens on click', () => {
    const onOpen = vi.fn()
    render(<TocDrawer headings={headings} open={false} onOpen={onOpen} onClose={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Table of contents' }))
    expect(onOpen).toHaveBeenCalled()
  })

  it('shows the sheet with the TOC and locks body scroll while open', () => {
    const { rerender, unmount } = render(
      <TocDrawer headings={headings} open onOpen={() => {}} onClose={() => {}} />,
    )
    expect(screen.getByRole('dialog', { hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Intro', hidden: true })).toHaveAttribute('href', '#intro')
    expect(document.body.style.overflow).toBe('hidden')
    rerender(<TocDrawer headings={headings} open={false} onOpen={() => {}} onClose={() => {}} />)
    expect(document.body.style.overflow).toBe('')
    rerender(<TocDrawer headings={headings} open onOpen={() => {}} onClose={() => {}} />)
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('closes on backdrop click but not on clicks inside the sheet', () => {
    const onClose = vi.fn()
    const { container } = render(<TocDrawer headings={headings} open onOpen={() => {}} onClose={onClose} />)
    fireEvent.click(screen.getByRole('dialog', { hidden: true }))
    fireEvent.click(container.querySelector('.toc-title'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(container.querySelector('.toc-drawer-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes after a heading link is clicked', () => {
    const onClose = vi.fn()
    render(<TocDrawer headings={headings} open onOpen={() => {}} onClose={onClose} />)
    fireEvent.click(screen.getByRole('link', { name: 'Intro', hidden: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape only while open', () => {
    const onClose = vi.fn()
    const { rerender } = render(<TocDrawer headings={headings} open onOpen={() => {}} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'a' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(<TocDrawer headings={headings} open={false} onOpen={() => {}} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
