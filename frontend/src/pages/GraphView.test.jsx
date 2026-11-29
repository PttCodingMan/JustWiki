import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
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

// The canvas renderers need WebGL / a real 2D context; stand-ins report which
// view the page chose to draw.
vi.mock('react-force-graph-2d', () => ({ default: () => <div data-testid="graph-2d" /> }))
vi.mock('react-force-graph-3d', () => ({ default: () => <div data-testid="graph-3d" /> }))
vi.mock('../lib/galaxy', () => ({
  buildStarfield: vi.fn(),
  disposeStarfield: vi.fn(),
  makeBloomPass: vi.fn(),
}))
vi.mock('../lib/planet', () => ({
  buildPlanetObject: vi.fn(),
  buildStarObject: vi.fn(),
}))

import GraphView from './GraphView'

function renderGraph() {
  return render(
    <MemoryRouter>
      <GraphView />
    </MemoryRouter>,
  )
}

describe('GraphView', () => {
  const realGetContext = HTMLCanvasElement.prototype.getContext

  beforeEach(() => {
    globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }
    HTMLCanvasElement.prototype.getContext = (kind) => (kind === 'webgl' ? {} : null)
  })

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = realGetContext
  })

  it('opens on the paper view even when 3D is available', async () => {
    renderGraph()
    expect(await screen.findByTestId('graph-2d')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Paper' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/scroll to zoom/i)).toBeInTheDocument()
  })

  it('switches to the 3D galaxy from the same view control', async () => {
    renderGraph()
    fireEvent.click(await screen.findByRole('button', { name: 'Galaxy' }))
    expect(await screen.findByTestId('graph-3d')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Galaxy' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/drag to rotate/i)).toBeInTheDocument()
  })

  it('offers only the paper view without WebGL', async () => {
    HTMLCanvasElement.prototype.getContext = () => null
    renderGraph()
    expect(await screen.findByTestId('graph-2d')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Galaxy' })).not.toBeInTheDocument()
  })
})
