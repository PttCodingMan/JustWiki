import { describe, it, expect, afterEach } from 'vitest'
import { gfm } from '@milkdown/kit/preset/gfm'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { math } from './math'
import { trailingParagraph } from './trailingParagraph'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [gfm, math, trailingParagraph].flat())
  return env
}

describe('trailing paragraph', () => {
  it.each([
    ['a formula', 'Intro\n\n$$\nE = mc^2\n$$'],
    ['a table', '| A | B |\n| - | - |\n| 1 | 2 |'],
    ['a divider', 'Intro\n\n***'],
    ['a code block', '```js\nx\n```'],
  ])('leaves room to type after %s that ends the document', async (_name, md) => {
    const { view, serialize } = await editorWith(md)
    const before = view.state.doc.childCount
    expect(view.state.doc.lastChild.type.name).toBe('paragraph')
    expect(view.state.doc.lastChild.content.size).toBe(0)

    view.dispatch(view.state.tr.insertText('after', view.state.doc.content.size - 1))
    expect(view.state.doc.child(before - 1).textContent).toBe('after')
    expect(serialize().trim().endsWith('after')).toBe(true)
  })

  it('does not change the markdown of a document it added room to', async () => {
    const md = 'Intro\n\n```js\nx\n```'
    const { serialize } = await editorWith(md)
    expect(serialize().trim()).toBe(md)
  })

  it('puts the room back when it is deleted', async () => {
    const { view } = await editorWith('```js\nx\n```')
    const { doc } = view.state
    view.dispatch(view.state.tr.delete(doc.content.size - doc.lastChild.nodeSize, doc.content.size))
    expect(view.state.doc.lastChild.type.name).toBe('paragraph')
  })

  it.each([
    ['a paragraph', 'Just text'],
    ['a list', '- one\n- two'],
    ['a quote', '> quoted'],
  ])('adds nothing after %s', async (_name, md) => {
    const { view } = await editorWith(md)
    expect(view.state.doc.childCount).toBe(1)
  })
})
