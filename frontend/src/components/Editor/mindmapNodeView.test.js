import { describe, it, expect, afterEach } from 'vitest'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'
import { codeBlockWithMeta } from './codeBlockMeta'
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import { createMindmapNodeViews, mindmapTrailingParagraph, mindmapKeys } from './mindmapNodeView'

let current = null
afterEach(async () => {
  await current?.destroy()
  current = null
})

function recordingHost() {
  const live = new Map()
  const host = {
    mount: (id, dom, block) => live.set(id, { dom, block }),
    update: (id, block) => live.set(id, { ...live.get(id), block }),
    unmount: (id) => live.delete(id),
  }
  return { host, live }
}

async function editorWith(markdown) {
  const { host, live } = recordingHost()
  const views = createMindmapNodeViews(host)
  current = await makeEditor(markdown, [codeBlockWithMeta, views.view, mindmapTrailingParagraph, mindmapKeys])
  return { ...current, live, posOf: views.posOf }
}

const blocks = (live) => [...live.values()].map((v) => v.block)

describe('createMindmapNodeViews', () => {
  it('hands each mindmap block to the host instead of showing its source', async () => {
    const { root, live } = await editorWith('```mindmap radial\n# Plan\n## Build\n```\n\n```js\nconst x = 1\n```')
    expect(blocks(live)).toEqual([{ content: '# Plan\n## Build', layout: 'radial' }])
    const [{ dom }] = live.values()
    expect(root.contains(dom)).toBe(true)
    expect(dom.textContent).not.toContain('# Plan')
    expect(root.querySelector('pre').textContent).toBe('const x = 1')
  })

  it('keeps the markdown unchanged', async () => {
    const md = '```mindmap rl\n- a\n  - b\n```'
    const { serialize } = await editorWith(md)
    expect(serialize().trim()).toBe(md)
  })

  it('passes changes of the block to the host', async () => {
    const { view, live } = await editorWith('```mindmap\n# A\n```')
    const [{ node, pos }] = findNodes(view.state.doc, 'code_block')
    const replacement = node.type.create({ language: 'mindmap', meta: 'radial' }, view.state.schema.text('# B'))
    view.dispatch(view.state.tr.replaceWith(pos, pos + node.nodeSize, replacement))
    expect(blocks(live)).toEqual([{ content: '# B', layout: 'radial' }])
  })

  it('releases the block from the host when it is deleted', async () => {
    const { view, live } = await editorWith('Intro\n\n```mindmap\n# A\n```')
    const [{ node, pos }] = findNodes(view.state.doc, 'code_block')
    view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize))
    expect(live.size).toBe(0)
  })

  it('turns a code block into a mindmap when its language becomes mindmap', async () => {
    const { view, live } = await editorWith('```js\n# A\n```')
    const [{ pos }] = findNodes(view.state.doc, 'code_block')
    view.dispatch(view.state.tr.setNodeAttribute(pos, 'language', 'mindmap'))
    expect(blocks(live)).toEqual([{ content: '# A', layout: 'lr' }])
  })

  it('reports where a block currently sits in the document', async () => {
    const { view, live, posOf } = await editorWith('Intro\n\n```mindmap\n# A\n```')
    const [id] = live.keys()
    view.dispatch(view.state.tr.insertText('More ', 1))
    const [{ pos }] = findNodes(view.state.doc, 'code_block')
    expect(posOf(id)).toBe(pos)
  })

  it('keeps an empty paragraph after a mindmap that ends the document, without touching the markdown', async () => {
    const md = '```mindmap\n# A\n## B\n```'
    const { view, serialize } = await editorWith(md)
    expect(view.state.doc.lastChild.type.name).toBe('paragraph')
    expect(serialize().trim()).toBe(md)

    view.dispatch(view.state.tr.delete(view.state.doc.content.size - view.state.doc.lastChild.nodeSize, view.state.doc.content.size))
    expect(view.state.doc.lastChild.type.name).toBe('paragraph')
  })

  it('adds nothing after other blocks', async () => {
    const { view } = await editorWith('```js\nx\n```')
    expect(view.state.doc.childCount).toBe(1)
  })

  describe('deleting around a mindmap', () => {
    function press(view, key) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      return view.someProp('handleKeyDown', (f) => f(view, event))
    }
    function caretAt(view, pos) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    }
    const mindmapPos = (view) => findNodes(view.state.doc, 'code_block')[0].pos

    it('Backspace after a mindmap selects it instead of merging text into it, then deletes it', async () => {
      const { view, serialize } = await editorWith('```mindmap\n# A\n## B\n```\n\nAfter')
      const para = view.state.doc.lastChild
      caretAt(view, view.state.doc.content.size - para.nodeSize + 1)
      press(view, 'Backspace')
      expect(view.state.selection).toBeInstanceOf(NodeSelection)
      expect(view.state.selection.from).toBe(mindmapPos(view))
      expect(serialize().trim()).toBe('```mindmap\n# A\n## B\n```\n\nAfter')
      press(view, 'Backspace')
      expect(serialize().trim()).toBe('After')
    })

    it('Delete before a mindmap selects it', async () => {
      const { view } = await editorWith('Before\n\n```mindmap\n# A\n## B\n```')
      caretAt(view, 1 + 'Before'.length)
      press(view, 'Delete')
      expect(view.state.selection).toBeInstanceOf(NodeSelection)
      expect(view.state.selection.from).toBe(mindmapPos(view))
    })

    it('leaves Backspace in the middle of text to the browser', async () => {
      const { view } = await editorWith('```mindmap\n# A\n## B\n```\n\nAfter')
      caretAt(view, view.state.doc.content.size - 1)
      expect(press(view, 'Backspace')).toBeFalsy()
      expect(view.state.selection).toBeInstanceOf(TextSelection)
    })
  })
})
