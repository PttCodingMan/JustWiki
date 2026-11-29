import { describe, it, expect, vi } from 'vitest'
import { render, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const mermaidRender = vi.fn(async () => ({ svg: '<svg data-testid="diagram"></svg>' }))
vi.mock('../../lib/mermaidBootstrap', () => ({
  ensureMermaid: () => ({ render: mermaidRender }),
}))

import MarkdownViewer from './MarkdownViewer'
import useTheme from '../../store/useTheme'

describe('MarkdownViewer mermaid diagrams', () => {
  it('redraws diagrams when the reader switches theme', async () => {
    render(
      <MemoryRouter>
        <MarkdownViewer content={'```mermaid\ngraph TD; A-->B\n```'} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(mermaidRender).toHaveBeenCalledTimes(1))

    act(() => useTheme.getState().setTheme('lamplight'))

    await waitFor(() => expect(mermaidRender).toHaveBeenCalledTimes(2))
  })
})
