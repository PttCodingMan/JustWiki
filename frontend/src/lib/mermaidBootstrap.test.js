import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), registerLayoutLoaders: vi.fn() },
}))
vi.mock('@mermaid-js/layout-elk', () => ({ default: [] }))

import mermaid from 'mermaid'
import { ensureMermaid } from './mermaidBootstrap'

function applyPalette(themeId, palette) {
  const root = document.documentElement
  root.setAttribute('data-theme', themeId)
  for (const [name, value] of Object.entries(palette)) root.style.setProperty(name, value)
}

const paper = {
  '--color-primary': '#17604f',
  '--color-primary-soft': '#e3efea',
  '--color-text': '#1d2430',
  '--color-text-secondary': '#545d6b',
  '--color-surface': '#ffffff',
  '--color-bg': '#f5f6f2',
  '--color-border': '#d9ddd5',
}

describe('ensureMermaid', () => {
  beforeEach(() => {
    mermaid.initialize.mockClear()
  })

  it('draws diagrams in the active wiki theme colours', async () => {
    applyPalette('journal', paper)
    await ensureMermaid()
    const config = mermaid.initialize.mock.calls.at(-1)[0]
    expect(config.theme).toBe('base')
    expect(config.themeVariables).toMatchObject({
      primaryColor: '#e3efea',
      primaryBorderColor: '#7fa89e',
      primaryTextColor: '#1d2430',
      lineColor: '#545d6b',
      background: '#ffffff',
    })
  })

  it('re-initialises when switching between two themes of the same brightness', async () => {
    applyPalette('journal', paper)
    await ensureMermaid()
    applyPalette('plain', { ...paper, '--color-primary': '#8f6d55' })
    await ensureMermaid()
    const config = mermaid.initialize.mock.calls.at(-1)[0]
    expect(config.themeVariables.primaryBorderColor).toBe('#c1afa2')
  })

  it('gives pie slices and mindmap branches distinct colours instead of one washed-out tint', async () => {
    applyPalette('journal', paper)
    await ensureMermaid()
    const vars = mermaid.initialize.mock.calls.at(-1)[0].themeVariables
    const slices = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => vars[`pie${i}`])
    const branches = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => vars[`cScale${i}`])
    expect(new Set(slices).size).toBe(8)
    expect(new Set(branches).size).toBe(8)
    expect(slices).not.toContain(paper['--color-primary-soft'])
    for (const colour of [...slices, ...branches]) expect(colour).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('writes subgraph titles in the same ink as node labels', async () => {
    applyPalette('title-ink', paper)
    await ensureMermaid()
    const vars = mermaid.initialize.mock.calls.at(-1)[0].themeVariables
    expect(vars.titleColor).toBe(paper['--color-text'])
  })

  it('accepts the 3-digit hex the production CSS minifier writes', async () => {
    applyPalette('plain', { ...paper, '--color-surface': '#fff' })
    await ensureMermaid()
    const vars = mermaid.initialize.mock.calls.at(-1)[0].themeVariables
    for (const name of ['primaryBorderColor', 'nodeBorder', 'pie1', 'cScale0', 'critBkgColor', 'noteBkgColor']) {
      expect(vars[name]).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(vars.primaryBorderColor).toBe('#7fa89e')
  })

  it('does not re-initialise when the theme has not changed', async () => {
    applyPalette('lamplight', paper)
    await ensureMermaid()
    mermaid.initialize.mockClear()
    await ensureMermaid()
    expect(mermaid.initialize).not.toHaveBeenCalled()
  })

  it('re-initialises when the reading font changes', async () => {
    applyPalette('journal', paper)
    document.documentElement.setAttribute('data-font', 'sans')
    await ensureMermaid()
    mermaid.initialize.mockClear()
    document.documentElement.setAttribute('data-font', 'plex')
    await ensureMermaid()
    expect(mermaid.initialize).toHaveBeenCalled()
  })
})
