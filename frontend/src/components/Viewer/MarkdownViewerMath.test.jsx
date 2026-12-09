import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }))

import MarkdownViewer from './MarkdownViewer'

describe('MarkdownViewer math', () => {
  it('never shows raw TeX while KaTeX loads, then renders the formula', async () => {
    const { container } = render(
      <MemoryRouter>
        <MarkdownViewer content={'Energy $E=mc^2$ here'} />
      </MemoryRouter>,
    )
    expect(container.querySelector('.katex-pending')).toBeNull()
    expect(container.textContent).not.toContain('E=mc^2')

    await waitFor(() => expect(container.querySelector('.katex')).not.toBeNull())
    expect(container.querySelector('.katex-pending')).toBeNull()
    expect(container.textContent).toContain('Energy')
  })

  it('renders pages without math right away', () => {
    const { container } = render(
      <MemoryRouter>
        <MarkdownViewer content={'Plain text'} />
      </MemoryRouter>,
    )
    expect(container.textContent).toContain('Plain text')
  })
})
