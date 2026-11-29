import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import TableOfContents from './TableOfContents'

describe('TableOfContents', () => {
  it('renders nothing when the page has no headings', () => {
    const { container } = render(<TableOfContents headings={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lists each heading as a link to its anchor', () => {
    render(<TableOfContents headings={[{ id: 'setup', text: 'Setup', level: 2 }]} />)
    expect(screen.getByRole('link', { name: 'Setup' })).toHaveAttribute('href', '#setup')
  })
})
