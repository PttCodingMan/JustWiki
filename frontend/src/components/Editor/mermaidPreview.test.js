import { describe, it, expect, afterEach, vi } from 'vitest'
import { TextSelection } from '@milkdown/kit/prose/state'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { blockHints } from './blockHints'
import { mermaidPreview } from './mermaidPreview'

vi.mock('../../lib/mermaidDraw', () => ({
  drawMermaid: vi.fn(async (el, code) => { el.innerHTML = `<svg data-code="${code.length}"></svg>` }),
}))

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [blockHints, mermaidPreview].flat())
  return env
}

const previews = (view) => [...view.dom.querySelectorAll('.mermaid-block')]

function press(view, key) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  return view.someProp('handleKeyDown', (f) => f(view, event)) || false
}

describe('mermaid preview', () => {
  it('draws the diagram right after a mermaid code block', async () => {
    const { view } = await editorWith('Intro\n\n```mermaid\ngraph TD; A-->B\n```\n\nAfter')
    expect(previews(view)).toHaveLength(1)
    const pre = view.dom.querySelector('pre')
    expect(pre.nextElementSibling).toBe(previews(view)[0])
    await vi.waitFor(() => expect(previews(view)[0].querySelector('svg')).not.toBeNull())
  })

  it('draws nothing for other code blocks', async () => {
    const { view } = await editorWith('```js\nx()\n```')
    expect(previews(view)).toHaveLength(0)
  })

  it('opens the code when the diagram is clicked', async () => {
    const { view } = await editorWith('Intro\n\n```mermaid\ngraph TD; A-->B\n```')
    previews(view)[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(view.state.selection.$from.parent.type.name).toBe('code_block')
  })

  it('moves into the code with the arrow keys from the paragraph after it', async () => {
    const { view } = await editorWith('Intro\n\n```mermaid\ngraph TD\n```\n\nAfter')
    view.dom.dispatchEvent(new FocusEvent('focus'))
    const after = view.state.doc.content.size - 'After'.length - 1
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, after)))
    expect(press(view, 'ArrowUp')).toBe(true)
    expect(view.state.selection.$from.parent.type.name).toBe('code_block')
  })

  it('moves into the code with the arrow keys from the paragraph before it', async () => {
    const { view } = await editorWith('Intro\n\n```mermaid\ngraph TD\n```\n\nAfter')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6)))
    expect(press(view, 'ArrowDown')).toBe(true)
    expect(view.state.selection.$from.parent.type.name).toBe('code_block')
  })

  it('does not change the markdown', async () => {
    const md = '```mermaid\ngraph TD; A-->B\n```'
    const { serialize } = await editorWith(md)
    expect(serialize().trim()).toBe(md)
  })
})
