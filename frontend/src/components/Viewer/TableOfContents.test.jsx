import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import TableOfContents from './TableOfContents'

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{`${useNavigationType()} ${location.pathname}${location.hash}`}</output>
}

function renderToc(headings) {
  return render(
    <MemoryRouter initialEntries={['/page/abc']}>
      <TableOfContents headings={headings} />
      <LocationProbe />
    </MemoryRouter>,
  )
}

describe('TableOfContents', () => {
  it('renders nothing when the page has no headings', () => {
    renderToc([])
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('lists each heading as a link to its anchor', () => {
    renderToc([{ id: 'setup', text: 'Setup', level: 2 }])
    expect(screen.getByRole('link', { name: 'Setup' })).toHaveAttribute('href', '#setup')
  })
})

describe('TableOfContents scroll tracking', () => {
  let observers
  class FakeObserver {
    constructor(cb, opts) {
      this.cb = cb
      this.opts = opts
      this.targets = []
      this.disconnect = vi.fn()
      observers.push(this)
    }
    observe(el) { this.targets.push(el) }
    fire(entries) {
      act(() => this.cb(entries.map(([target, isIntersecting]) => ({ target, isIntersecting }))))
    }
  }

  const headings = [
    { id: 'h-a', text: 'Alpha', level: 1 },
    { id: 'h-b', text: 'Beta', level: 2 },
    { id: 'h-c', text: 'Gamma', level: 3 },
  ]
  let page

  beforeEach(() => {
    observers = []
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    page = document.createElement('div')
    page.innerHTML = headings.map((h) => `<h2 id="${h.id}">${h.text}</h2>`).join('')
    document.body.appendChild(page)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    page.remove()
  })

  const item = (text) => screen.getByRole('link', { name: text }).closest('li')

  it('observes the page headings and marks the topmost visible one active', () => {
    const { unmount } = renderToc(headings)
    const [obs] = observers
    expect(obs.targets.map((t) => t.id)).toEqual(['h-a', 'h-b', 'h-c'])
    expect(item('Alpha')).toHaveClass('toc-level-1')
    expect(item('Gamma')).toHaveClass('toc-level-3')

    const el = (id) => document.getElementById(id)
    obs.fire([[el('h-c'), true], [el('h-b'), true]])
    expect(item('Beta')).toHaveClass('toc-active')
    expect(item('Gamma')).not.toHaveClass('toc-active')
    // Entries only report changes; Gamma is still visible after Beta leaves.
    obs.fire([[el('h-b'), false]])
    expect(item('Gamma')).toHaveClass('toc-active')
    // Nothing visible: keep the last active heading.
    obs.fire([[el('h-c'), false]])
    expect(item('Gamma')).toHaveClass('toc-active')

    unmount()
    expect(obs.disconnect).toHaveBeenCalled()
  })

  it('scrolls to a heading on click, points the URL at it without a new history entry, and marks it active', () => {
    const scrollIntoView = vi.fn()
    document.getElementById('h-b').scrollIntoView = scrollIntoView
    renderToc(headings)
    fireEvent.click(screen.getByRole('link', { name: 'Beta' }))
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(screen.getByTestId('location')).toHaveTextContent('REPLACE /page/abc#h-b')
    expect(item('Beta')).toHaveClass('toc-active')
  })

  it('jumps without animation when the reader prefers reduced motion', () => {
    const matchMedia = vi.spyOn(window, 'matchMedia')
      .mockImplementation((query) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    const scrollIntoView = vi.fn()
    document.getElementById('h-b').scrollIntoView = scrollIntoView
    try {
      renderToc(headings)
      fireEvent.click(screen.getByRole('link', { name: 'Beta' }))
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
    } finally {
      matchMedia.mockRestore()
    }
  })

  it('ignores clicks on headings missing from the page', () => {
    renderToc([...headings, { id: 'gone', text: 'Gone', level: 2 }])
    fireEvent.click(screen.getByRole('link', { name: 'Gone' }))
    expect(item('Gone')).not.toHaveClass('toc-active')
    expect(screen.getByTestId('location')).toHaveTextContent('POP /page/abc')
  })

  it('keeps the active item scrolled into view inside the rail', () => {
    renderToc(headings)
    const rail = screen.getByRole('navigation')
    Object.defineProperty(rail, 'clientHeight', { configurable: true, value: 100 })
    const li = (text) => item(text)
    const place = (text, top, height = 20) => {
      Object.defineProperty(li(text), 'offsetTop', { configurable: true, value: top })
      Object.defineProperty(li(text), 'offsetHeight', { configurable: true, value: height })
    }
    place('Alpha', 10)
    place('Beta', 300)
    place('Gamma', 50)
    const el = (id) => document.getElementById(id)
    const [obs] = observers

    // Below the visible window → scroll down so its bottom edge shows.
    rail.scrollTop = 0
    obs.fire([[el('h-b'), true]])
    expect(rail.scrollTop).toBe(220)

    // Above the visible window → scroll up to its top.
    obs.fire([[el('h-b'), false], [el('h-a'), true]])
    expect(rail.scrollTop).toBe(10)

    // Already visible → leave the scroll alone.
    obs.fire([[el('h-a'), false], [el('h-c'), true]])
    expect(rail.scrollTop).toBe(10)
  })
})
