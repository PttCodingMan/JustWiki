import { describe, it, expect } from 'vitest'
import { Schema } from '@milkdown/kit/prose/model'
import { buildDecorations, findCallouts } from './callout'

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

describe('buildDecorations', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'text*' },
      code_block: { group: 'block', content: 'text*', code: true },
      text: {},
    },
  })
  const block = (type, text) => schema.node(type, null, text ? [schema.text(text)] : [])

  it('leaves a code block that shows callout syntax undecorated', () => {
    const doc = schema.node('doc', null, [block('code_block', ':::tip\nPick a template first.\n:::')])
    expect(buildDecorations(doc).find()).toEqual([])
  })

  it('decorates a callout written in paragraphs', () => {
    const doc = schema.node('doc', null, [block('paragraph', ':::tip'), block('paragraph', 'Pick one.'), block('paragraph', ':::')])
    expect(buildDecorations(doc).find().length).toBeGreaterThan(0)
  })
})
