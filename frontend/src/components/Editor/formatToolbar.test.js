import { describe, it, expect } from 'vitest'
import { Schema } from '@milkdown/kit/prose/model'
import { EditorState, TextSelection } from '@milkdown/kit/prose/state'
import { applyLink, linkRange, markActive, removeLink } from './formatToolbar'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
  marks: {
    strong: {},
    link: { attrs: { href: {} }, inclusive: false },
  },
})

function stateWith(parts, from, to = from) {
  const para = schema.node('paragraph', null, parts.map(([text, marks = []]) => schema.text(text, marks)))
  const doc = schema.node('doc', null, [para])
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) })
}
const link = (href) => schema.marks.link.create({ href })
let result
const capture = (tr) => { result = tr }

describe('markActive', () => {
  it('is true when the selection carries the mark anywhere, so the button shows what a click removes', () => {
    const s = stateWith([['bold', [schema.marks.strong.create()]], [' plain']], 1, 5)
    expect(markActive(s, schema.marks.strong)).toBe(true)
    const mixed = stateWith([['bold', [schema.marks.strong.create()]], [' plain']], 1, 8)
    expect(markActive(mixed, schema.marks.strong)).toBe(true)
    const none = stateWith([['bold', [schema.marks.strong.create()]], [' plain']], 6, 11)
    expect(markActive(none, schema.marks.strong)).toBe(false)
  })
})

describe('linkRange', () => {
  it('finds the whole link around the cursor, and right after it', () => {
    const parts = [['see '], ['the docs', [link('https://a.example')]], [' now']]
    expect(linkRange(stateWith(parts, 7))).toEqual({ from: 5, to: 13, href: 'https://a.example' })
    expect(linkRange(stateWith(parts, 13))).toEqual({ from: 5, to: 13, href: 'https://a.example' })
    expect(linkRange(stateWith(parts, 2))).toBeNull()
  })
})

describe('applyLink / removeLink', () => {
  it('links the selected text', () => {
    const s = stateWith([['read the docs']], 10, 14)
    expect(applyLink(s, capture, ' https://a.example ')).toBe(true)
    const node = result.doc.firstChild.child(1)
    expect(node.text).toBe('docs')
    expect(node.marks[0].attrs.href).toBe('https://a.example')
  })

  it('inserts the address as its own link text when nothing is selected', () => {
    const s = stateWith([['see ']], 5)
    applyLink(s, capture, 'https://a.example')
    expect(result.doc.textContent).toBe('see https://a.example')
    expect(result.doc.firstChild.child(1).marks[0].attrs.href).toBe('https://a.example')
    // Typing after the new link does not extend it
    expect(result.storedMarks ?? []).toEqual([])
  })

  it('ignores an empty address', () => {
    expect(applyLink(stateWith([['x']], 1, 2), capture, '   ')).toBe(false)
  })

  it('removes the link under the cursor', () => {
    const s = stateWith([['see '], ['the docs', [link('https://a.example')]]], 7)
    expect(removeLink(s, capture)).toBe(true)
    expect(result.doc.rangeHasMark(1, result.doc.content.size, schema.marks.link)).toBe(false)
    expect(removeLink(stateWith([['plain']], 2), capture)).toBe(false)
  })
})
