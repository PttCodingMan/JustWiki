import { describe, it, expect, afterEach, vi } from 'vitest'
import { formatShortcut } from './shortcut'

const onPlatform = (platform) => vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)

afterEach(() => { vi.restoreAllMocks() })

describe('formatShortcut', () => {
  it('shows Mod as ⌘ on a Mac, where Ctrl+K would delete to the end of the line', () => {
    onPlatform('MacIntel')
    expect(formatShortcut('Mod-k')).toBe('⌘K')
  })

  it('puts Mac modifiers in Apple order', () => {
    onPlatform('MacIntel')
    expect(formatShortcut('Mod-Alt-x')).toBe('⌥⌘X')
  })

  it('treats iPad keyboards as Mac', () => {
    onPlatform('iPad')
    expect(formatShortcut('Mod-b')).toBe('⌘B')
  })

  it('shows Mod as Ctrl elsewhere', () => {
    onPlatform('Win32')
    expect(formatShortcut('Mod-k')).toBe('Ctrl+K')
    expect(formatShortcut('Mod-Alt-x')).toBe('Ctrl+Alt+X')
  })
})
