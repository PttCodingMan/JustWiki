import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({
      data: {
        nodes: [
          { id: 1, slug: 'a', title: 'Alpha', parent_id: null },
          { id: 2, slug: 'b', title: 'Beta', parent_id: 1 },
        ],
        links: [{ source: 1, target: 2, type: 'hierarchy' }],
      },
    })),
  },
}))

// The canvas renderer needs a real 2D context; a stand-in shows the page
// mounted it.
vi.mock('react-force-graph-2d', () => ({ default: () => <div data-testid="graph-2d" /> }))

import GraphView from './GraphView'

function renderGraph() {
  return render(
    <MemoryRouter>
      <GraphView />
    </MemoryRouter>,
  )
}

describe('GraphView', () => {
  beforeEach(() => {
    globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }
  })

  it('draws the paper graph with its usage hint', async () => {
    renderGraph()
    expect(await screen.findByTestId('graph-2d')).toBeInTheDocument()
    expect(screen.getByText(/scroll to zoom/i)).toBeInTheDocument()
    expect(screen.getByText(/2 pages · 1 links/)).toBeInTheDocument()
  })

  it('offers no view switcher', async () => {
    renderGraph()
    await screen.findByTestId('graph-2d')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('is titled the way the sidebar names it', async () => {
    renderGraph()
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Graph View')
  })
})
