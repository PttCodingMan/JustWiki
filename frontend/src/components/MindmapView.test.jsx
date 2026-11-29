import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import MindmapView from './MindmapView'
import useMindmapTheme from '../store/useMindmapTheme'
import { _resetMeasureCacheForTests } from '../lib/mindmapLayout'

beforeEach(() => {
  cleanup()
  // Reset mindmap-theme store between tests so palette selection from one
  // test doesn't leak into another.
  useMindmapTheme.setState({ theme: 'classic' })
})

describe('MindmapView', () => {
  it('renders a rect per node and a path per edge', () => {
    const md = `# Root\n\n## A\n\n## B\n`
    const { container } = render(<MindmapView content={md} title="Ignored" />)
    // Scope to the mindmap SVG — the theme dropdown button has its own
    // chevron `<svg><path>` that we must not count.
    const mindmap = container.querySelector('svg[role="img"]')
    const rects = mindmap.querySelectorAll('rect')
    const paths = mindmap.querySelectorAll('.mindmap-edges path')
    // 3 nodes → 3 rects; 2 non-root edges → 2 paths.
    expect(rects.length).toBe(3)
    expect(paths.length).toBe(2)
  })

  it('labels each node with the parsed text', () => {
    const md = `# Root\n\n## Child\n`
    const { container } = render(<MindmapView content={md} title="" />)
    const texts = [...container.querySelectorAll('svg text')].map(
      (el) => el.textContent,
    )
    expect(texts).toEqual(expect.arrayContaining(['Root', 'Child']))
  })

  it('shows a friendly error panel when the markdown has no structure', () => {
    render(<MindmapView content="just prose" title="X" />)
    expect(
      screen.getByText(/心智圖頁面需要至少包含 heading 或 bullet list 結構/),
    ).toBeInTheDocument()
  })

  it('lets the reader change the mindmap palette', async () => {
    const md = `# R\n\n## A\n`
    const { container } = render(<MindmapView content={md} title="" />)
    // Open the theme dropdown — the button is labelled with the current palette
    // name, so we locate it by aria-label.
    const trigger = screen.getByRole('button', { name: /mindmap theme/i })
    fireEvent.click(trigger)
    // Pick the Colorful palette.
    fireEvent.click(screen.getByRole('button', { name: /^Colorful/ }))
    // The root rect (first in document order) should now carry the Colorful
    // palette's lv0 fill instead of the classic CSS-var reference.
    const firstRect = container.querySelector('svg rect')
    expect(firstRect.getAttribute('fill')).toBe('#e76f51')
    // Wiki-theme dropdown is gone; subsequent render of the same view uses
    // the store's updated selection.
    expect(useMindmapTheme.getState().theme).toBe('colorful')
  })

  it('uses CSS variables for the classic palette so the wiki theme wins', () => {
    const md = `# R\n\n## A\n`
    const { container } = render(<MindmapView content={md} title="" />)
    const firstRect = container.querySelector('svg rect')
    // Classic palette defers to `var(--mindmap-lv0-fill)` at the root.
    expect(firstRect.getAttribute('fill')).toBe('var(--mindmap-lv0-fill)')
  })

  it('draws node labels in the wiki theme display font', () => {
    document.documentElement.style.setProperty('--font-display', '"Test Hand", serif')
    try {
      const { container } = render(<MindmapView content={`# R\n\n## A\n`} title="" />)
      const nodes = container.querySelector('.mindmap-nodes')
      expect(nodes.getAttribute('font-family')).toBe('"Test Hand", serif')
    } finally {
      document.documentElement.style.removeProperty('--font-display')
    }
  })

  it('keeps the display font while glyphs for new text are still loading', () => {
    document.documentElement.style.setProperty('--font-display', '"Test Hand", serif')
    const fonts = new EventTarget()
    fonts.check = () => false
    fonts.load = () => new Promise(() => {})
    document.fonts = fonts
    try {
      const { container } = render(<MindmapView content={`# R\n\n## 新字\n`} title="" />)
      const nodes = container.querySelector('.mindmap-nodes')
      expect(nodes.getAttribute('font-family')).toBe('"Test Hand", serif')
    } finally {
      delete document.fonts
      document.documentElement.style.removeProperty('--font-display')
    }
  })

  it('re-measures nodes once the web font finishes loading', async () => {
    let fontLoaded = false
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = () => ({
      font: '',
      measureText: (text) => ({ width: text.length * (fontLoaded ? 20 : 8) }),
    })
    _resetMeasureCacheForTests()
    let finishLoading
    document.fonts = {
      check: () => fontLoaded,
      load: () => new Promise((resolve) => (finishLoading = resolve)),
    }
    try {
      const { container } = render(<MindmapView content={`# Root\n\n## A\n`} title="" />)
      const before = Number(container.querySelector('svg[role="img"] rect').getAttribute('width'))
      fontLoaded = true
      await act(async () => finishLoading([]))
      const after = Number(container.querySelector('svg[role="img"] rect').getAttribute('width'))
      expect(after - before).toBe(4 * (20 - 8))
    } finally {
      delete document.fonts
      HTMLCanvasElement.prototype.getContext = original
      _resetMeasureCacheForTests()
    }
  })

  it('never shrinks labels below a readable size when fitting a wide map', () => {
    const { container } = render(<MindmapView content={`# Root\n\n## A\n\n## B\n`} title="" />)
    const svg = container.querySelector('svg[role="img"]')
    const naturalWidth = Number(svg.getAttribute('viewBox').split(' ')[2])
    const fontPx = Number(container.querySelector('.mindmap-nodes').getAttribute('font-size'))
    const smallestScale = parseFloat(svg.style.minWidth) / naturalWidth
    expect(fontPx * smallestScale).toBeGreaterThanOrEqual(10)
  })

  it('opens a map wider than its container scrolled to the root', () => {
    const containerWidth = 400
    const renderedSvgWidth = 1000
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(containerWidth)
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: renderedSvgWidth })
    try {
      const md = `# Root\n\n## A\n\n## B\n\n## C\n\n## D\n`
      const { container } = render(<MindmapView content={md} title="" layout="radial" />)
      const svg = container.querySelector('svg[role="img"]')
      const scale = renderedSvgWidth / Number(svg.getAttribute('viewBox').split(' ')[2])
      const rootX = Number(/translate\(([-\d.]+),/.exec(svg.querySelector('.mindmap-nodes > g').getAttribute('transform'))[1])
      expect(svg.parentElement.scrollLeft).toBeCloseTo(rootX * scale - containerWidth / 2, 0)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('previews the classic palette in the wiki theme colours', () => {
    render(<MindmapView content={`# R\n\n## A\n`} title="" />)
    const trigger = screen.getByRole('button', { name: /mindmap theme/i })
    const swatch = trigger.querySelector('span > span')
    expect(swatch.style.background).toBe('var(--color-primary)')
  })

  it('renders an SVG <image> for nodes with a same-origin image', () => {
    const md = `# Root\n\n## ![logo](/api/media/abc.png) Branded\n## Plain\n`
    const { container } = render(<MindmapView content={md} title="" />)
    const mindmap = container.querySelector('svg[role="img"]')
    const images = mindmap.querySelectorAll('image')
    expect(images.length).toBe(1)
    const img = images[0]
    // jsdom serializes the SVG `href` attribute as either `href` or `xlink:href`
    // depending on React version; either is acceptable here.
    expect(img.getAttribute('href') || img.getAttribute('xlink:href')).toBe(
      '/api/media/abc.png',
    )
    expect(img.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
  })

  it('omits the <image> element entirely when no image is parsed', () => {
    const md = `# R\n\n## A\n`
    const { container } = render(<MindmapView content={md} title="" />)
    const mindmap = container.querySelector('svg[role="img"]')
    expect(mindmap.querySelectorAll('image').length).toBe(0)
  })

  it('drops cross-origin image URLs but still renders the surrounding text', () => {
    const md = `# R\n\n## ![bad](https://evil.example.com/x.png) Hello\n`
    const { container } = render(<MindmapView content={md} title="" />)
    const mindmap = container.querySelector('svg[role="img"]')
    expect(mindmap.querySelectorAll('image').length).toBe(0)
    const texts = [...mindmap.querySelectorAll('text')].map((t) => t.textContent)
    expect(texts).toContain('Hello')
  })

  it('persists a chosen palette to localStorage', () => {
    const md = `# R\n\n## A\n`
    render(<MindmapView content={md} title="" />)
    fireEvent.click(screen.getByRole('button', { name: /mindmap theme/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Pastel/ }))
    expect(localStorage.getItem('mindmapTheme')).toBe('pastel')
  })
})
