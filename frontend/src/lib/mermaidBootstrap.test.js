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

  it('draws diagrams in the active wiki theme colours', () => {
    applyPalette('journal', paper)
    ensureMermaid()
    const config = mermaid.initialize.mock.calls.at(-1)[0]
    expect(config.theme).toBe('base')
    expect(config.themeVariables).toMatchObject({
      primaryColor: '#e3efea',
      primaryBorderColor: '#17604f',
      primaryTextColor: '#1d2430',
      lineColor: '#545d6b',
      background: '#ffffff',
    })
  })

  it('re-initialises when switching between two themes of the same brightness', () => {
    applyPalette('journal', paper)
    ensureMermaid()
    applyPalette('plain', { ...paper, '--color-primary': '#8f6d55' })
    ensureMermaid()
    const config = mermaid.initialize.mock.calls.at(-1)[0]
    expect(config.themeVariables.primaryBorderColor).toBe('#8f6d55')
  })

  it('does not re-initialise when the theme has not changed', () => {
    applyPalette('lamplight', paper)
    ensureMermaid()
    mermaid.initialize.mockClear()
    ensureMermaid()
    expect(mermaid.initialize).not.toHaveBeenCalled()
  })

  it('re-initialises when the reading font changes', () => {
    applyPalette('journal', paper)
    document.documentElement.setAttribute('data-font', 'sans')
    ensureMermaid()
    mermaid.initialize.mockClear()
    document.documentElement.setAttribute('data-font', 'plex')
    ensureMermaid()
    expect(mermaid.initialize).toHaveBeenCalled()
  })
})
