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

  it('paints the journal theme before React loads even when the system prefers dark', () => {
    mockSystemDarkPreference(true)
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-theme')).toBe('journal')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('paints a previously chosen dark theme as dark before React loads', () => {
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('plain-dark'))
    resetDocument()

    runPrePaintScript()

    expect(document.documentElement.getAttribute('data-theme')).toBe('plain-dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('applies the saved reading font before React loads', () => {
    localStorage.setItem('font', 'plex')
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-font')).toBe('plex')
  })

  it('moves a retired light theme to Plain and keeps it as the saved choice', () => {
    localStorage.setItem('theme', 'sand')
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-theme')).toBe('plain')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem('theme')).toBe('plain')
  })

  it('moves a retired dark theme to Plain dark', () => {
    localStorage.setItem('theme', 'nord')
    runPrePaintScript()
    expect(document.documentElement.getAttribute('data-theme')).toBe('plain-dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('theme')).toBe('plain-dark')
    expect(localStorage.getItem('theme-dark')).toBe('1')
  })
})
