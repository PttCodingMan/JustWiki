import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import BrandMark from './BrandMark'

describe('BrandMark', () => {
  it('renders a decorative notebook SVG using theme CSS variables', () => {
    const { container } = render(<BrandMark className="h-7 w-7" />)
    const svg = container.querySelector('svg')

    expect(svg).not.toBeNull()
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('viewBox', '0 0 32 32')
    expect(svg).toHaveClass('h-7', 'w-7')
    expect(svg.innerHTML).toContain('var(--color-primary)')
    expect(svg.innerHTML).toContain('var(--stamp)')
    // 頂欄的標誌只留本子和書籤；小尺寸下點點和螢光筆會糊成一團
    expect(svg.innerHTML).not.toContain('var(--marker)')
    expect(svg.querySelectorAll('circle')).toHaveLength(0)
  })

  it('forwards custom props such as inline style', () => {
    const { container } = render(<BrandMark style={{ opacity: 0.5 }} />)
    const svg = container.querySelector('svg')

    expect(svg).toHaveStyle({ opacity: '0.5' })
  })
})
