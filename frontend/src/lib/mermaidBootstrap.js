/**
 * Centralized Mermaid initialization.
 *
 * Before this existed, MarkdownViewer.jsx was calling `mermaid.initialize`
 * at module scope AND inside `renderMermaidIn` on every render. That was
 * harmless but noisy; once MindmapView needed its own init too, the risk
 * of two components racing on the global theme setting got real. Everyone
 * now goes through `ensureMermaid()` — init runs once per theme switch.
 */
import mermaid from 'mermaid'
import elkLayouts from '@mermaid-js/layout-elk'

mermaid.registerLayoutLoaders(elkLayouts)

let lastThemeKey = null

function themeKey() {
  const root = document.documentElement
  return `${root.getAttribute('data-theme')}|${root.classList.contains('dark')}|${root.getAttribute('data-font')}`
}

// Mermaid's `base` theme is the only one that takes custom colours. Every
// wiki theme declares these variables as plain hex, which is what Mermaid's
// colour maths can parse (it can't read color-mix()).
function themeVariables() {
  const style = getComputedStyle(document.documentElement)
  const read = (name) => style.getPropertyValue(name).trim()
  return {
    darkMode: document.documentElement.classList.contains('dark'),
    background: read('--color-surface'),
    primaryColor: read('--color-primary-soft'),
    primaryBorderColor: read('--color-primary'),
    primaryTextColor: read('--color-text'),
    secondaryColor: read('--color-bg'),
    tertiaryColor: read('--color-surface'),
    lineColor: read('--color-text-secondary'),
    textColor: read('--color-text'),
    fontFamily: getComputedStyle(document.body).fontFamily,
  }
}

/**
 * Idempotent init. Safe to call on every render: we short-circuit when the
 * wiki theme is the same as the previous call.
 */
export function ensureMermaid() {
  if (typeof document === 'undefined') return mermaid
  const key = themeKey()
  if (key === lastThemeKey) return mermaid
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: themeVariables(),
    securityLevel: 'strict',
  })
  lastThemeKey = key
  return mermaid
}

export default mermaid
