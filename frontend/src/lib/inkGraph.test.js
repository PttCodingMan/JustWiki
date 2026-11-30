import { describe, it, expect, vi, afterEach } from 'vitest'
import { readInk, withAlpha, inkRadius, drawInkNode, paintInkPointer } from './inkGraph'

const ink = {
  ink: '#112233',
  text: '#000000',
  muted: '#777777',
  paper: '#ffffff',
  marker: '#ffee00',
  font: 'Caveat',
}

function fakeCtx() {
  return {
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    fillStyle: null,
    strokeStyle: null,
    lineWidth: null,
    font: null,
    textAlign: null,
    textBaseline: null,
  }
}

describe('readInk', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style')
  })

  it('reads the theme colours from CSS variables', () => {
    const root = document.documentElement
    root.style.setProperty('--color-primary', ' #123456 ')
    root.style.setProperty('--color-text', '#000')
    root.style.setProperty('--color-text-secondary', '#666')
    root.style.setProperty('--color-bg', '#fff')
    root.style.setProperty('--marker', '#ff0')
    root.style.setProperty('--font-display', 'Caveat')
    expect(readInk(root)).toEqual({
      ink: '#123456',
      text: '#000',
      muted: '#666',
      paper: '#fff',
      marker: '#ff0',
      font: 'Caveat',
    })
  })

  it('returns empty strings when the theme has not set the variables', () => {
    const el = document.createElement('div')
    expect(readInk(el).ink).toBe('')
  })
})

describe('withAlpha', () => {
  it('appends an alpha byte to 6-digit hex colours', () => {
    expect(withAlpha('#112233', 1)).toBe('#112233ff')
    expect(withAlpha('#AABBCC', 0)).toBe('#AABBCC00')
    expect(withAlpha('#112233', 0.5)).toBe('#11223380')
  })

  it('leaves any other colour format untouched', () => {
    expect(withAlpha('#123', 0.5)).toBe('#123')
    expect(withAlpha('rgb(0 0 0)', 0.5)).toBe('rgb(0 0 0)')
  })
})

describe('inkRadius', () => {
  it('grows with the square root of the link count', () => {
    expect(inkRadius({})).toBe(3)
    expect(inkRadius({ linkCount: 4 })).toBeCloseTo(3 + 2 * 1.8)
  })
})

describe('drawInkNode', () => {
  it('skips nodes the simulation has not placed yet', () => {
    const ctx = fakeCtx()
    drawInkNode({ title: 'x' }, ctx, 1, ink)
    drawInkNode({ title: 'x', x: 0 }, ctx, 1, ink)
    expect(ctx.arc).not.toHaveBeenCalled()
  })

  it('draws a plain page as a filled dot without a label when zoomed out', () => {
    const ctx = fakeCtx()
    drawInkNode({ x: 10, y: 20, title: 'Leaf' }, ctx, 1, ink)
    expect(ctx.arc).toHaveBeenCalledTimes(1)
    expect(ctx.arc).toHaveBeenCalledWith(10, 20, 3, 0, Math.PI * 2)
    expect(ctx.fillStyle).toBe(ink.ink)
    expect(ctx.fill).toHaveBeenCalledTimes(1)
    expect(ctx.stroke).not.toHaveBeenCalled()
    expect(ctx.fillText).not.toHaveBeenCalled()
  })

  it('labels every page once zoomed in far enough', () => {
    const ctx = fakeCtx()
    drawInkNode({ x: 0, y: 0, title: 'Leaf' }, ctx, 2, ink)
    expect(ctx.fillText).toHaveBeenCalledWith('Leaf', 0, 3 + 4 / 2)
    expect(ctx.fillStyle).toBe(ink.muted)
    expect(ctx.font).toBe(`${12.5 / 2}px Caveat`)
  })

  it('labels every page when asked to, regardless of zoom', () => {
    const ctx = fakeCtx()
    drawInkNode({ x: 0, y: 0, title: 'Leaf' }, ctx, 1, ink, { labelAll: true })
    expect(ctx.fillText).toHaveBeenCalledTimes(1)
  })

  it('draws a page with children as an open circle with a dark label', () => {
    const ctx = fakeCtx()
    drawInkNode({ x: 0, y: 0, title: 'Parent', isStar: true }, ctx, 1, ink)
    expect(ctx.stroke).toHaveBeenCalledTimes(1)
    expect(ctx.strokeStyle).toBe(ink.ink)
    expect(ctx.lineWidth).toBe(1.75)
    expect(ctx.font).toBe('14px Caveat')
    expect(ctx.fillStyle).toBe(ink.text)
    expect(ctx.fillText).toHaveBeenCalledWith('Parent', 0, 7)
  })

  it('highlights the selected page with a marker halo and a label', () => {
    const ctx = fakeCtx()
    const fills = []
    ctx.fill = vi.fn(() => fills.push(ctx.fillStyle))
    drawInkNode({ x: 0, y: 0, title: 'Picked' }, ctx, 1, ink, { selected: true })
    expect(ctx.arc).toHaveBeenNthCalledWith(1, 0, 0, 3 + 6, 0, Math.PI * 2)
    expect(fills).toEqual([ink.marker, ink.ink])
    expect(ctx.fillText).toHaveBeenCalledWith('Picked', 0, 7)
    expect(ctx.fillStyle).toBe(ink.text)
  })

  it('guards against a zero zoom scale', () => {
    const ctx = fakeCtx()
    drawInkNode({ x: 0, y: 0, title: 'x', isStar: true }, ctx, 0, ink)
    expect(Number.isFinite(ctx.lineWidth)).toBe(true)
  })
})

describe('paintInkPointer', () => {
  it('paints a hit area slightly larger than the dot', () => {
    const ctx = fakeCtx()
    paintInkPointer({ x: 5, y: 6 }, '#010203', ctx)
    expect(ctx.fillStyle).toBe('#010203')
    expect(ctx.arc).toHaveBeenCalledWith(5, 6, 5, 0, Math.PI * 2)
    expect(ctx.fill).toHaveBeenCalled()
  })

  it('skips unplaced nodes', () => {
    const ctx = fakeCtx()
    paintInkPointer({ x: null, y: 1 }, '#000', ctx)
    expect(ctx.arc).not.toHaveBeenCalled()
  })
})
