import { describe, it, expect, afterEach } from 'vitest'
import { TextSelection } from '@milkdown/kit/prose/state'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { calloutDecorations } from './callout'
import { stickyNotes } from './stickyNotes'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editor(markdown) {
  env = await makeEditor(markdown, [calloutDecorations, stickyNotes])
  return env.view
}

const copies = (view) => [...view.dom.querySelectorAll('.sticky-note')]
const folded = (view) => [...view.dom.querySelectorAll(':scope > .sticky-folded')].map((el) => el.textContent)
const caretAt = (view, text) => {
  let at = null
  view.state.doc.descendants((node, pos) => {
    if (at == null && node.isText && node.text.includes(text)) at = pos + node.text.indexOf(text)
  })
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)))
}

const NOTES = 'Intro\n\n:::sticky\nRight note\n:::\n\nMiddle\n\n:::sticky left\nLeft note\n:::\n\nEnd'

describe('sticky notes in the editor', () => {
  it('draws each note as the page does and folds its paragraphs away', async () => {
    const view = await editor(NOTES)
    caretAt(view, 'End')
    expect(copies(view).map((n) => [...n.classList].filter((c) => c.startsWith('sticky-note')).join(' '))).toEqual([
      'sticky-note sticky-note--right sticky-note--tilt-0',
      'sticky-note sticky-note--left sticky-note--tilt-1',
    ])
    expect(copies(view).map((n) => n.textContent.trim())).toEqual(['Right note', 'Left note'])
    expect(copies(view).every((n) => n.contentEditable === 'false')).toBe(true)
    expect(folded(view).every((t) => t.includes(':::'))).toBe(true)
    expect(folded(view).length).toBeGreaterThan(0)
  })

  it('opens the note the cursor is in and keeps the others folded', async () => {
    const view = await editor(NOTES)
    caretAt(view, 'Right note')
    expect(copies(view).map((n) => n.textContent.trim())).toEqual(['Left note'])
    expect(folded(view).some((t) => t.includes('Right note'))).toBe(false)
    expect(folded(view).some((t) => t.includes('Left note'))).toBe(true)
  })

  it('redraws a note with what was typed into it once the cursor leaves', async () => {
    const view = await editor(NOTES)
    caretAt(view, 'Right note')
    view.dispatch(view.state.tr.insertText('Changed ', view.state.selection.from))
    caretAt(view, 'End')
    expect(copies(view)[0].textContent.trim()).toBe('Changed Right note')
  })

  it('leaves the Markdown as written', async () => {
    const view = await editor(NOTES)
    caretAt(view, 'End')
    expect(env.serialize(view.state.doc)).toBe((await makeEditor(NOTES).then(async (plain) => {
      const out = plain.serialize()
      await plain.destroy()
      return out
    })))
  })
})
