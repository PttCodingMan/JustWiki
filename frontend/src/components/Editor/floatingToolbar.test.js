import { describe, it, expect } from 'vitest'
import { toolbarPosition } from './floatingToolbar'

const bounds = { left: 280, right: 1120, top: 60, bottom: 896 }
const size = { width: 580, height: 40 }
const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })

describe('toolbarPosition', () => {
  it('sits just above the block, aligned to its left edge', () => {
    expect(toolbarPosition({ anchor: rect(300, 400, 400, 200), size, bounds, gap: 8 })).toEqual({ left: 300, top: 352 })
  })

  it('stays inside the right edge when the block starts too far right', () => {
    expect(toolbarPosition({ anchor: rect(700, 400, 400, 200), size, bounds, gap: 8 }).left).toBe(540)
  })

  it('stays inside the left edge when the block hangs out to the left', () => {
    expect(toolbarPosition({ anchor: rect(200, 400, 400, 200), size, bounds, gap: 8 }).left).toBe(280)
  })

  it('goes below a block with no room above it', () => {
    expect(toolbarPosition({ anchor: rect(300, 70, 400, 200), size, bounds, gap: 8 }).top).toBe(278)
  })

  it('pins to the top of the visible area when the block fills it', () => {
    expect(toolbarPosition({ anchor: rect(300, -200, 400, 1400), size, bounds, gap: 8 }).top).toBe(60)
  })

  it('has no position once the block is scrolled out of the visible area', () => {
    expect(toolbarPosition({ anchor: rect(300, -400, 400, 200), size, bounds, gap: 8 })).toBeNull()
    expect(toolbarPosition({ anchor: rect(300, 950, 400, 200), size, bounds, gap: 8 })).toBeNull()
  })

  it('starts at the left edge when it is wider than the area', () => {
    const narrow = { left: 4, right: 386, top: 60, bottom: 840 }
    expect(toolbarPosition({ anchor: rect(40, 400, 300, 200), size, bounds: narrow, gap: 8 }).left).toBe(4)
  })
})
