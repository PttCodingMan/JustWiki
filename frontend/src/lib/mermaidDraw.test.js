import { describe, it, expect, vi } from 'vitest'
import { drawMermaid } from './mermaidDraw'
import { ensureMermaid } from './mermaidBootstrap'

vi.mock('./mermaidBootstrap', () => ({ ensureMermaid: vi.fn() }))

describe('drawMermaid', () => {
  it('shows the error in the block when Mermaid cannot even start', async () => {
    vi.mocked(ensureMermaid).mockImplementation(() => { throw new Error('Unsupported color format: ""') })
    const el = document.createElement('div')
    await expect(drawMermaid(el, 'graph TD')).resolves.toBeUndefined()
    expect(el.querySelector('.mermaid-error')?.textContent).toBe('Mermaid error: Unsupported color format: ""')
  })

  it('draws the diagram Mermaid returns', async () => {
    vi.mocked(ensureMermaid).mockReturnValue({ render: async () => ({ svg: '<svg id="d"></svg>' }) })
    const el = document.createElement('div')
    await drawMermaid(el, 'graph TD')
    expect(el.querySelector('svg#d')).not.toBeNull()
  })
})
