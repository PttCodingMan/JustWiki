import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import useTheme from './useTheme'

function mockSystemDarkPreference(prefersDark) {
  window.matchMedia.mockImplementation((query) => ({
    matches: prefersDark && query === '(prefers-color-scheme: dark)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

describe('useTheme Store', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    mockSystemDarkPreference(false)
    
    // Reset document element
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-font')
    document.documentElement.classList.remove('dark')
  })

  it('should initialize with the journal theme by default', () => {
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.init()
    })
    expect(result.current.theme).toBe('journal')
    expect(result.current.dark).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('journal')
  })

  it('should start on the journal theme even when the system prefers dark', () => {
    mockSystemDarkPreference(true)
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.init()
    })
    expect(result.current.theme).toBe('journal')
    expect(result.current.dark).toBe(false)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('should keep a saved light theme even when the system prefers dark', () => {
    localStorage.setItem('theme', 'plain')
    mockSystemDarkPreference(true)
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.init()
    })
    expect(result.current.theme).toBe('plain')
  })

  it('should initialize with saved theme from localStorage', () => {
    localStorage.setItem('theme', 'lamplight')
    const { result } = renderHook(() => useTheme())
    // We need to call init because the store might have been created already in another test
    act(() => {
      result.current.init()
    })
    expect(result.current.theme).toBe('lamplight')
    expect(result.current.dark).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('lamplight')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('should set theme and update localStorage and DOM', () => {
    const { result } = renderHook(() => useTheme())
    
    act(() => {
      result.current.setTheme('plain-dark')
    })

    expect(result.current.theme).toBe('plain-dark')
    expect(result.current.dark).toBe(true)
    expect(localStorage.getItem('theme')).toBe('plain-dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('plain-dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('should handle non-dark themes correctly', () => {
    const { result } = renderHook(() => useTheme())
    
    act(() => {
      result.current.setTheme('plain')
    })

    expect(result.current.theme).toBe('plain')
    expect(result.current.dark).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('plain')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('should fall back to the journal theme on init if saved theme is invalid', () => {
    localStorage.setItem('theme', 'invalid-theme')
    const { result } = renderHook(() => useTheme())
    
    act(() => {
      result.current.init()
    })

    expect(result.current.theme).toBe('journal')
    expect(document.documentElement.getAttribute('data-theme')).toBe('journal')
  })

  it('should default to the sans font on init', () => {
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.init()
    })
    expect(result.current.font).toBe('sans')
    expect(document.documentElement.getAttribute('data-font')).toBe('sans')
  })

  it('should set font and update localStorage and DOM', () => {
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.setFont('jetbrains')
    })
    expect(result.current.font).toBe('jetbrains')
    expect(localStorage.getItem('font')).toBe('jetbrains')
    expect(document.documentElement.getAttribute('data-font')).toBe('jetbrains')
  })

  it('should ignore unknown fonts and fall back to sans on init', () => {
    const { result } = renderHook(() => useTheme())
    act(() => {
      result.current.setFont('plex')
      result.current.setFont('comic-sans')
    })
    expect(result.current.font).toBe('plex')

    localStorage.setItem('font', 'comic-sans')
    act(() => {
      result.current.init()
    })
    expect(result.current.font).toBe('sans')
    expect(document.documentElement.getAttribute('data-font')).toBe('sans')
  })
})
