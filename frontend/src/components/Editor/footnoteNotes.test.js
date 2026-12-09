import { describe, it, expect, afterEach } from 'vitest'
import { gfm } from '@milkdown/kit/preset/gfm'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { calloutDecorations } from './callout'
import { footnoteNotes } from './footnoteNotes'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [gfm, calloutDecorations, footnoteNotes].flat())
  return env
}

const marks = (view) => [...view.dom.querySelectorAll('sup[data-type="footnote_reference"]')].map((s) => s.textContent)
const defs = (view) => [...view.dom.querySelectorAll('dl[data-type="footnote_definition"]')]
const sidenotes = (view) => [...view.dom.querySelectorAll('.sidenote')]

describe('footnote numbers', () => {
  it('numbers the marks in the order notes are first referenced, as the page does', async () => {
    const { view } = await editorWith('A[^b] B[^a] C[^b]\n\n[^a]: first\n\n[^b]: second')
    expect(marks(view)).toEqual(['1', '2', '1'])
  })

  it('numbers each definition to match its marks', async () => {
    const { view } = await editorWith('A[^b] B[^a]\n\n[^a]: first\n\n[^b]: second')
    expect(defs(view).map((d) => d.querySelector('dt').textContent)).toEqual(['2', '1'])
  })

  it('keeps the label on the mark for the cursor tag', async () => {
    const { view } = await editorWith('A[^name]\n\n[^name]: note')
    expect(view.dom.querySelector('sup[data-type="footnote_reference"]').dataset.label).toBe('name')
  })

  it('shows a mark with no definition as the plain text the page shows', async () => {
    const { view } = await editorWith('A[^missing]')
    expect(marks(view)).toEqual([])
    expect(view.dom.textContent).toContain('A[^missing]')
  })

  it('renumbers when a new mark goes in front', async () => {
    const { view } = await editorWith('A[^a] B[^b]\n\n[^a]: x\n\n[^b]: y')
    const ref = view.state.schema.nodes.footnote_reference.create({ label: 'b' })
    view.dispatch(view.state.tr.insert(1, ref))
    expect(marks(view)).toEqual(['1', '2', '1'])
  })
})

describe('end-of-page notes', () => {
  const endList = (view) => view.dom.querySelector('.footnotes')
  const items = (view) => [...view.dom.querySelectorAll('.footnotes .footnote-item')]

  it('draws the page’s numbered list of notes after the last block, in number order', async () => {
    const { view } = await editorWith('A[^b] B[^a]\n\n[^a]: first\n\nMiddle\n\n[^b]: second')
    expect(endList(view)).not.toBeNull()
    expect(view.dom.lastElementChild.contains(endList(view)) || view.dom.lastElementChild === endList(view)).toBe(true)
    expect(items(view).map((li) => li.textContent.replace('↩︎', '').trim())).toEqual(['second', 'first'])
  })

  it('marks the notes that also sit in the margin, as the page does', async () => {
    const { view } = await editorWith('A[^a]\n\n## H[^b]\n\n[^a]: text\n\n[^b]: heading note')
    expect(items(view).map((li) => li.classList.contains('has-sidenote'))).toEqual([true, false])
  })

  it('folds the written definitions away until one is being edited', async () => {
    const { view } = await editorWith('A[^a]\n\n[^a]: note text')
    expect(defs(view)[0].classList.contains('is-editing')).toBe(false)
    items(view)[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(view.state.selection.$from.node(1).type.name).toBe('footnote_definition')
    expect(defs(view)[0].classList.contains('is-editing')).toBe(true)
  })

  it('draws no list for a page without notes', async () => {
    const { view } = await editorWith('Just text')
    expect(endList(view)).toBeNull()
  })
})

describe('sidenotes', () => {
  it('copies a note made of text beside its first mark', async () => {
    const { view } = await editorWith('A[^a] and again[^a].\n\n[^a]: Some **bold** note.')
    expect(sidenotes(view)).toHaveLength(1)
    const note = sidenotes(view)[0]
    expect(note.querySelector('.sidenote-num').textContent).toBe('1')
    expect(note.textContent).toContain('Some bold note.')
    expect(note.querySelector('strong')?.textContent).toBe('bold')
    expect(view.dom.querySelector('.footnote-item').classList.contains('has-sidenote')).toBe(true)
  })

  it.each([
    ['a note holding a list', 'A[^a]\n\n[^a]: Intro\n\n    - one\n    - two'],
    ['a mark in a heading', '## Title[^a]\n\n[^a]: note'],
    ['a mark in a table cell', '| A |\n| - |\n| x[^a] |\n\n[^a]: note'],
    ['a mark in a callout', ':::tip\nTip text[^a]\n:::\n\n[^a]: note'],
  ])('leaves %s in the end-of-page list', async (_name, md) => {
    const { view } = await editorWith(md)
    expect(sidenotes(view)).toHaveLength(0)
    expect(view.dom.querySelector('.footnote-item').classList.contains('has-sidenote')).toBe(false)
  })

  it('puts the cursor in the note’s definition when the margin copy is clicked', async () => {
    const { view } = await editorWith('A[^a]\n\n[^a]: note text')
    sidenotes(view)[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    const { $from } = view.state.selection
    expect($from.node(1).type.name).toBe('footnote_definition')
  })

  it('marks the definition being edited so it can be shown', async () => {
    const { view } = await editorWith('A[^a]\n\n[^a]: note text')
    sidenotes(view)[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(defs(view)[0].classList.contains('is-editing')).toBe(true)
  })
})

it('does not change the markdown', async () => {
  const md = 'A[^b] B[^a]\n\n[^a]: first\n\n[^b]: second'
  const { serialize } = await editorWith(md)
  const out = serialize()
  expect(out).toContain('A[^b] B[^a]')
  expect(out).toContain('[^a]: first')
  expect(out).toContain('[^b]: second')
})
