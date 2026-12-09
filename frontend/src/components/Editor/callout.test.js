import { describe, it, expect } from 'vitest'
import { Schema } from '@milkdown/kit/prose/model'
import { buildDecorations, findCallouts, openingLength, removeCallout, switchCalloutType } from './callout'
import { EditorState } from '@milkdown/kit/prose/state'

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

  it('finds sticky notes, with or without a side', () => {
    expect(findCallouts([':::sticky left', 'Hi', ':::'])).toEqual([{ type: 'sticky', start: 0, end: 2 }])
    expect(findCallouts([':::sticky\nHi\n:::'])).toEqual([{ type: 'sticky', start: 0, end: 0 }])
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

describe('callout markers and type switching', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      hardbreak: { group: 'inline', inline: true, leafText: () => '\n' },
      text: { group: 'inline' },
      bullet_list: { group: 'block', content: 'list_item+' },
      list_item: { content: 'paragraph block*' },
    },
  })
  const para = (...parts) => schema.node('paragraph', null, parts.map((p) => (p === '\n' ? schema.node('hardbreak') : schema.text(p))))
  const classesAt = (set, from, to) => set.find(from, to).map((d) => d.type.attrs?.class).filter(Boolean)

  it('hides the markers and the line breaks next to them when the cursor is elsewhere', () => {
    // :::warning <br> Body <br> :::
    const doc = schema.node('doc', null, [para(':::warning', '\n', 'Body', '\n', ':::')])
    const set = buildDecorations(doc, { from: 13, to: 13 })
    const hidden = set.find().filter((d) => d.type.attrs?.class?.includes('callout-marker-hidden'))
    expect(hidden.map((d) => [d.from, d.to])).toEqual([[1, 12], [16, 20]])
    expect(set.find().some((d) => d.type.spec?.key?.startsWith('callout-title-warning'))).toBe(true)
  })

  it('keeps a marker visible while the selection touches it', () => {
    const doc = schema.node('doc', null, [para(':::tip', '\n', 'Body', '\n', ':::')])
    const set = buildDecorations(doc, { from: 3, to: 3 })
    expect(classesAt(set, 1, 7)).toContain('callout-marker')
    expect(set.find().some((d) => d.type.spec?.key?.startsWith('callout-title'))).toBe(false)
  })

  it('marks a paragraph that holds only the opening marker, so only its label takes room', () => {
    const doc = schema.node('doc', null, [para(':::info'), para('Body'), para(':::')])
    const set = buildDecorations(doc, { from: 10, to: 10 })
    expect(set.find().some((d) => d.type.attrs?.class === 'callout-opener-only')).toBe(true)
  })

  it('leaves the opening paragraph as a text line while the cursor is on its marker', () => {
    const doc = schema.node('doc', null, [para(':::info'), para('Body'), para(':::')])
    const set = buildDecorations(doc, { from: 3, to: 3 })
    expect(set.find().some((d) => d.type.attrs?.class === 'callout-opener-only')).toBe(false)
  })

  it('marks the callout the cursor is in, and not one it is outside of', () => {
    const doc = schema.node('doc', null, [para(':::info'), para('Body'), para(':::'), para('After')])
    const inside = buildDecorations(doc, { from: 10, to: 10 })
    expect(inside.find().filter((d) => d.type.attrs?.class?.includes('callout-has-caret'))).toHaveLength(3)
    const outside = buildDecorations(doc, { from: 22, to: 22 })
    expect(outside.find().some((d) => d.type.attrs?.class?.includes('callout-has-caret'))).toBe(false)
  })

  it('finds a closing marker that Markdown folded into the last list item', () => {
    // :::warning <br> Intro, then a list whose last item ends with <br> :::
    const list = schema.node('bullet_list', null, [
      schema.node('list_item', null, [para('One')]),
      schema.node('list_item', null, [para('Two', '\n', ':::')]),
    ])
    const doc = schema.node('doc', null, [para(':::warning', '\n', 'Intro'), list, para('After')])
    const set = buildDecorations(doc, { from: 40, to: 40 })
    const blocks = set.find().filter((d) => d.type.attrs?.class?.includes('callout-block'))
    // 開頭段落 0–18、清單 18–38；`:::` 在 32–35，連同前面的換行（31）一起收起
    expect(blocks.map((d) => [d.from, d.to])).toEqual([[0, 18], [18, 38]])
    const hidden = set.find().filter((d) => d.type.attrs?.class?.includes('callout-marker-hidden'))
    expect(hidden.map((d) => [d.from, d.to])).toContainEqual([31, 35])
  })

  it('collapses a paragraph that holds only the closing marker', () => {
    const doc = schema.node('doc', null, [para(':::info'), para('Body'), para(':::')])
    const set = buildDecorations(doc, { from: 10, to: 10 })
    expect(set.find().some((d) => d.type.attrs?.class === 'callout-closer-hidden')).toBe(true)
  })

  it('switches the type by rewriting only the marker text', () => {
    const doc = schema.node('doc', null, [para(':::info', '\n', 'Body', '\n', ':::')])
    let state = { doc, tr: null }
    const dispatched = []
    const view = {
      get state() {
        return {
          doc: state.doc,
          get tr() {
            const steps = []
            const tr = {
              insertText(text, from, to) { steps.push({ text, from, to }); return tr },
              steps,
            }
            return tr
          },
        }
      },
      dispatch: (tr) => dispatched.push(...tr.steps),
    }
    expect(switchCalloutType(view, 1, 'info', 'danger')).toBe(true)
    expect(dispatched).toEqual([{ text: ':::danger', from: 1, to: 8 }])
    // Text moved since the menu opened: leave it alone
    expect(switchCalloutType(view, 1, 'tip', 'danger')).toBe(false)
    expect(dispatched).toHaveLength(1)
  })
  function viewOf(doc) {
    let state = EditorState.create({ doc })
    return {
      get state() { return state },
      dispatch: (tr) => { state = state.apply(tr) },
    }
  }

  it('removes a one-paragraph callout but keeps its text', () => {
    const view = viewOf(schema.node('doc', null, [para(':::warning', '\n', 'Body text', '\n', ':::')]))
    expect(removeCallout(view, 1)).toBe(true)
    expect(view.state.doc.textContent).toBe('Body text')
  })

  it('removes the marker paragraphs of a multi-paragraph callout', () => {
    const view = viewOf(schema.node('doc', null, [para('Before'), para(':::info'), para('Body'), para(':::'), para('After')]))
    expect(removeCallout(view, 9)).toBe(true)
    const texts = []
    view.state.doc.forEach((n) => texts.push(n.textContent))
    expect(texts).toEqual(['Before', 'Body', 'After'])
    expect(removeCallout(view, 9)).toBe(false)
  })
})

describe('sticky note markers', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      hardbreak: { group: 'inline', inline: true, leafText: () => '\n' },
      text: { group: 'inline' },
    },
  })
  const para = (...parts) => schema.node('paragraph', null, parts.map((p) => (p === '\n' ? schema.node('hardbreak') : schema.text(p))))
  const hiddenRanges = (set) => set.find().filter((d) => d.type.attrs?.class?.includes('callout-marker-hidden')).map((d) => [d.from, d.to])

  it('counts the side word as part of the opening marker', () => {
    expect(openingLength(':::sticky left', 'sticky')).toBe(14)
    expect(openingLength(':::sticky right\nHi', 'sticky')).toBe(15)
    expect(openingLength(':::sticky lefty', 'sticky')).toBe(9)
    expect(openingLength(':::info left', 'info')).toBe(7)
  })

  it('hides `:::sticky left` together with its side word', () => {
    // :::sticky left <br> Hi <br> :::
    const doc = schema.node('doc', null, [para(':::sticky left', '\n', 'Hi', '\n', ':::')])
    const set = buildDecorations(doc, { from: 17, to: 17 })
    expect(hiddenRanges(set)[0]).toEqual([1, 16])
    expect(set.find().some((d) => d.type.attrs?.class?.includes('callout-sticky'))).toBe(true)
  })

  it('drops the side word when a sticky note becomes a callout', () => {
    const doc = schema.node('doc', null, [para(':::sticky left'), para('Hi'), para(':::')])
    let state = EditorState.create({ doc })
    const view = { get state() { return state }, dispatch: (tr) => { state = state.apply(tr) } }
    expect(switchCalloutType(view, 1, 'sticky', 'tip')).toBe(true)
    expect(state.doc.firstChild.textContent).toBe(':::tip')
  })
})
