import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ThemeSwitcher from './ThemeSwitcher'
import useTheme from '../store/useTheme'

const root = document.documentElement

describe('ThemeSwitcher', () => {
  beforeEach(() => {
    useTheme.setState({ theme: 'journal', dark: false, font: 'sans' })
    root.setAttribute('data-theme', 'journal')
    root.classList.remove('dark')
  })

  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Change theme' }))

  it('toggles the menu and lists every theme and font', () => {
    render(<ThemeSwitcher />)
    const trigger = screen.getByRole('button', { name: 'Change theme' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    openMenu()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    for (const name of ['Journal', 'Lamplight', 'Plain', 'Plain dark', 'Theme font', 'JetBrains Mono', 'IBM Plex Mono']) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    expect(screen.getAllByText('Monospace')).toHaveLength(2)
    expect(screen.getByText('Default')).toBeInTheDocument()
    openMenu()
    expect(screen.queryByText('Lamplight')).toBeNull()
  })

  it('previews a theme on hover and restores the saved one on leave', () => {
    render(<ThemeSwitcher />)
    openMenu()
    fireEvent.mouseEnter(screen.getByText('Lamplight').closest('button'))
    expect(root.getAttribute('data-theme')).toBe('lamplight')
    expect(root.classList.contains('dark')).toBe(true)
    fireEvent.mouseLeave(screen.getByText('Theme').parentElement)
    expect(root.getAttribute('data-theme')).toBe('journal')
    expect(root.classList.contains('dark')).toBe(false)
    expect(useTheme.getState().theme).toBe('journal')
  })

  it('commits a theme on click and closes', () => {
    render(<ThemeSwitcher />)
    openMenu()
    fireEvent.click(screen.getByText('Plain dark').closest('button'))
    expect(useTheme.getState().theme).toBe('plain-dark')
    expect(useTheme.getState().dark).toBe(true)
    expect(root.getAttribute('data-theme')).toBe('plain-dark')
    expect(screen.queryByText('Lamplight')).toBeNull()
  })

  it('sets the font without closing the menu', () => {
    render(<ThemeSwitcher />)
    openMenu()
    fireEvent.click(screen.getByText('IBM Plex Mono').closest('button'))
    expect(useTheme.getState().font).toBe('plex')
    expect(root.getAttribute('data-font')).toBe('plex')
    expect(screen.getByText('Lamplight')).toBeInTheDocument()
  })

  it('restores the saved theme and closes on an outside click', () => {
    render(
      <div>
        <span>outside</span>
        <ThemeSwitcher />
      </div>,
    )
    openMenu()
    fireEvent.mouseEnter(screen.getByText('Lamplight').closest('button'))
    expect(root.getAttribute('data-theme')).toBe('lamplight')
    // Inside clicks keep it open.
    fireEvent.mouseDown(screen.getByText('Theme'))
    expect(screen.getByText('Lamplight')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('outside'))
    expect(screen.queryByText('Lamplight')).toBeNull()
    expect(root.getAttribute('data-theme')).toBe('journal')
  })

  it('falls back to the journal palette for an unknown theme id', () => {
    useTheme.setState({ theme: 'retired-theme' })
    render(<ThemeSwitcher />)
    openMenu()
    fireEvent.mouseLeave(screen.getByText('Theme').parentElement)
    expect(root.getAttribute('data-theme')).toBe('retired-theme')
    expect(root.classList.contains('dark')).toBe(false)
  })
})
