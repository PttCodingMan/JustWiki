import { describe, it, expect, afterEach } from 'vitest'
import { TextSelection, NodeSelection } from '@milkdown/kit/prose/state'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { imageLayout } from './imageLayout'
import { wikilink } from './wikilink'
import { blockHints } from './blockHints'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [imageLayout, wikilink, blockHints].flat())
  return env
}

// 第 index 個頂層區塊的 DOM 與文件位置
function block(view, index) {
  let pos = 0
  for (let i = 0; i < index; i++) pos += view.state.doc.child(i).nodeSize
  return { pos, dom: view.nodeDOM(pos) }
}

function putCursorIn(view, index, offset = 1) {
  const { pos } = block(view, index)
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + offset)))
}

describe('block hints', () => {
  it('marks the heading the cursor is in, and only that one', async () => {
    const { view } = await editorWith('## First\n\nText\n\n### Second')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    putCursorIn(view, 0)
    expect(block(view, 0).dom.classList.contains('has-caret')).toBe(true)
    expect(block(view, 2).dom.classList.contains('has-caret')).toBe(false)

    putCursorIn(view, 1)
    expect(block(view, 0).dom.classList.contains('has-caret')).toBe(false)
  })

  it('leaves the heading the page opens on as the page shows it until someone types', async () => {
    const { view } = await editorWith('## First\n\nText')
    putCursorIn(view, 0)
    expect(block(view, 0).dom.classList.contains('has-caret')).toBe(false)
  })

  it('marks the code block the cursor is in', async () => {
    const { view } = await editorWith('Intro\n\n```\nx = 1\n```')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    putCursorIn(view, 1)
    expect(block(view, 1).dom.classList.contains('has-caret')).toBe(true)
  })

  it('keeps the code block marked while focus moves to its language field', async () => {
    const { view } = await editorWith('Intro\n\n```\nx = 1\n```')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    putCursorIn(view, 1)
    const field = document.createElement('input')
    block(view, 1).dom.appendChild(field)
    view.dom.dispatchEvent(new FocusEvent('blur', { relatedTarget: field }))
    expect(block(view, 1).dom.classList.contains('has-caret')).toBe(true)

    view.dom.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
    expect(block(view, 1).dom.classList.contains('has-caret')).toBe(false)
  })

  it.each([
    ['a centred image', '![a](/x.png){.center width=50%}'],
    ['a plain image', '![a](/x.png)'],
  ])('drops the empty line under a paragraph that holds only %s', async (_name, md) => {
    const { view } = await editorWith(`${md}\n\nAfter`)
    putCursorIn(view, 1)
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(true)
  })

  it('drops the empty line under a paragraph that holds only an embedded page', async () => {
    const { view } = await editorWith('![[Some page]]\n\nAfter')
    putCursorIn(view, 1)
    expect(view.state.doc.child(0).firstChild.type.name).toBe('wikilink')
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(true)
  })

  it('leaves a paragraph with an ordinary page link as it is', async () => {
    const { view } = await editorWith('[[Some page]]\n\nAfter')
    putCursorIn(view, 1)
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(false)
  })

  it('collapses a paragraph that holds only a wrapped image', async () => {
    const { view } = await editorWith('![a](/x.png){.wrap-right width=40%}\n\nText beside it')
    putCursorIn(view, 1)
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(true)
  })

  it('keeps it collapsed when the page opens with the selection in it but nobody is typing', async () => {
    const { view } = await editorWith('![a](/x.png)\n\nAfter')
    putCursorIn(view, 0, 2)
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(true)
  })

  it('keeps that paragraph open while the text cursor is in it', async () => {
    const { view } = await editorWith('![a](/x.png){.wrap-left}\n\nText beside it')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    putCursorIn(view, 0, 2)
    expect(view.state.selection.$from.parent).toBe(view.state.doc.child(0))
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(false)
  })

  it('keeps it collapsed while the image itself is selected', async () => {
    const { view } = await editorWith('![a](/x.png){.wrap-left}\n\nText beside it')
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 1)))
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(true)
  })

  it.each([
    ['an image in line with text', '![a](/x.png){.wrap-left} and words'],
    ['text only', 'Just words'],
  ])('leaves a paragraph with %s as it is', async (_name, md) => {
    const { view } = await editorWith(`${md}\n\nAfter`)
    putCursorIn(view, 1)
    expect(block(view, 0).dom.classList.contains('is-object-only')).toBe(false)
  })

  function press(view, key) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    return view.someProp('handleKeyDown', (f) => f(view, event)) || false
  }

  it.each([
    ['ArrowLeft', 2, 1],
    ['ArrowUp', 2, 1],
  ])('%s from the start of the next paragraph goes into the image paragraph', async (key, from, offset) => {
    const { view } = await editorWith('Before\n\n![a](/x.png)\n\nAfter')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    putCursorIn(view, from, offset)
    expect(press(view, key)).toBe(true)
    expect(view.state.selection.$from.parent).toBe(view.state.doc.child(1))
    expect(block(view, 1).dom.classList.contains('is-object-only')).toBe(false)
  })

  it.each(['ArrowRight', 'ArrowDown'])('%s from the end of the paragraph before goes into the image paragraph', async (key) => {
    const { view } = await editorWith('Before\n\n![a](/x.png)\n\nAfter')
    putCursorIn(view, 0, 1 + 'Before'.length)
    expect(press(view, key)).toBe(true)
    expect(view.state.selection.$from.parent).toBe(view.state.doc.child(1))
  })

  it('leaves arrow keys alone next to an ordinary paragraph', async () => {
    const { view } = await editorWith('Before\n\nAfter')
    putCursorIn(view, 1, 1)
    expect(press(view, 'ArrowLeft')).toBe(false)
  })

  it('does not change the markdown', async () => {
    const md = '## Title\n\n![a](/x.png){.wrap-right width=40%}\n\nText'
    const { view, serialize } = await editorWith(md)
    putCursorIn(view, 0)
    expect(serialize().trim()).toBe(md)
  })
})
