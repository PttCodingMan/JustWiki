import { describe, it, expect, afterEach } from 'vitest'
import { TextSelection } from '@milkdown/kit/prose/state'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { codeBlockWithMeta } from './codeBlockMeta'
import { insertMindmapBlock, replaceMindmapBlock } from './mindmapBlock'

let current = null
afterEach(async () => {
  await current?.destroy()
  current = null
})

async function editorWith(markdown) {
  current = await makeEditor(markdown, [codeBlockWithMeta])
  return current
}

function placeCursorAtEnd(view) {
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)))
}

describe('insertMindmapBlock', () => {
  it('turns an empty paragraph into a mindmap fence with the chosen layout', async () => {
    const { view, serialize } = await editorWith('')
    insertMindmapBlock(view, { content: '# Plan\n## Build', layout: 'radial' })
    expect(serialize().trim()).toBe('```mindmap radial\n# Plan\n## Build\n```')
  })

  it('inserts at the cursor and keeps the surrounding text', async () => {
    const { view, serialize } = await editorWith('Intro')
    placeCursorAtEnd(view)
    insertMindmapBlock(view, { content: '- a', layout: 'lr' })
    expect(serialize().trim()).toBe('Intro\n\n```mindmap lr\n- a\n```')
  })
})

describe('replaceMindmapBlock', () => {
  const DOC = [
    '```js\nconst x = 1\n```',
    '```mindmap\n# First\n```',
    'Middle text',
    '```mindmap rl\n# Second\n```',
  ].join('\n\n')

  it('rewrites only the mindmap at the given index', async () => {
    const { view, serialize } = await editorWith(DOC)
    expect(replaceMindmapBlock(view, 1, { content: '# Changed\n## Leaf', layout: 'radial' })).toBe(true)
    expect(serialize().trim()).toBe([
      '```js\nconst x = 1\n```',
      '```mindmap\n# First\n```',
      'Middle text',
      '```mindmap radial\n# Changed\n## Leaf\n```',
    ].join('\n\n'))
  })

  it('leaves the document alone when the index has no mindmap', async () => {
    const { view, serialize } = await editorWith(DOC)
    const before = serialize()
    expect(replaceMindmapBlock(view, 2, { content: '# X', layout: 'lr' })).toBe(false)
    expect(serialize()).toBe(before)
  })
})
