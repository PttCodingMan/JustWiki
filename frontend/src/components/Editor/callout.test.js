import { describe, it, expect } from 'vitest'
import { findCallouts } from './callout'

describe('findCallouts', () => {
  it('spans the blocks from the opening marker to the closing one', () => {
    const blocks = ['Intro', ':::warning', 'Never skip backups', ':::', 'Outro']
    expect(findCallouts(blocks)).toEqual([{ type: 'warning', start: 1, end: 3 }])
  })

  it('treats a callout written as one paragraph as a single-block callout', () => {
    expect(findCallouts([':::tip\nPick a template first.\n:::'])).toEqual([{ type: 'tip', start: 0, end: 0 }])
  })

  it('ignores an opening marker that is never closed', () => {
    expect(findCallouts([':::info', 'still typing'])).toEqual([])
  })

  it('ignores container names the viewer does not render as callouts', () => {
    expect(findCallouts([':::spoiler', 'text', ':::'])).toEqual([])
  })
})
