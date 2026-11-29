import { describe, it, expect, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import useTheme from './store/useTheme'
import script from '../public/theme-init.js?raw'

function runPrePaintScript() {
  new Function(script)()
}

function mockSystemDarkPreference(prefersDark) {
  window.matchMedia.mockImplementation((query) => ({
    matches: prefersDark && query === '(prefers-color-scheme: dark)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function resetDocument() {
  const root = document.documentElement
  root.removeAttribute('data-theme')
  root.removeAttribute('data-font')
  root.classList.remove('dark')
}

describe('pre-paint theme script', () => {
  beforeEach(() => {
    localStorage.clear()
    mockSystemDarkPreference(false)
    resetDocument()
  })

  it('paints the dark default before React loads when the system prefers dark', () => {
    mockSystemDarkPreference(true)
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-theme')).toBe('lamplight')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('paints a previously chosen dark theme as dark before React loads', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('forest'))
    resetDocument()

    runPrePaintScript()

    expect(document.documentElement.getAttribute('data-theme')).toBe('forest')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('applies the saved reading font before React loads', () => {
    localStorage.setItem('font', 'plex')
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-font')).toBe('plex')
  })
})
