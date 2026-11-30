import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import i18n from '../i18n'
import LanguageSwitcher from './LanguageSwitcher'

describe('LanguageSwitcher', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'))
  })

  it('opens a menu listing supported languages with the current one checked', () => {
    render(<LanguageSwitcher />)
    const trigger = screen.getByRole('button', { name: 'Change language' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Language')).toBeInTheDocument()
    const english = screen.getByText('English').closest('button')
    expect(english).toHaveTextContent('✓')
    expect(screen.getByText('日本語').closest('button')).not.toHaveTextContent('✓')
    expect(screen.getByText('正體中文')).toBeInTheDocument()
    expect(screen.getByText('한국어')).toBeInTheDocument()
  })

  it('changes the language and closes on select', async () => {
    render(<LanguageSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Change language' }))
    await act(async () => {
      fireEvent.click(screen.getByText('日本語'))
    })
    expect(i18n.language).toBe('ja')
    expect(screen.queryByText('English')).toBeNull()
  })

  it('closes on an outside mousedown but not an inside one', () => {
    render(
      <div>
        <p>elsewhere</p>
        <LanguageSwitcher />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Change language' }))
    fireEvent.mouseDown(screen.getByText('English'))
    expect(screen.getByText('English')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('elsewhere'))
    expect(screen.queryByText('English')).toBeNull()
  })
})
