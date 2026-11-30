import { describe, it, expect, afterEach } from 'vitest'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'
import { codeBlockWithMeta } from './codeBlockMeta'

let current = null
afterEach(async () => {
  await current?.destroy()
  current = null
})

async function roundtrip(markdown) {
  current = await makeEditor(markdown, [codeBlockWithMeta])
  return current.serialize().trim()
}

describe('codeBlockWithMeta', () => {
  it('keeps the fence meta after the language when saving', async () => {
    expect(await roundtrip('```mindmap radial\n# Root\n```')).toBe('```mindmap radial\n# Root\n```')
  })

  it('keeps fences without meta unchanged', async () => {
    expect(await roundtrip('```js\nconst a = 1\n```')).toBe('```js\nconst a = 1\n```')
  })

  it('exposes language and meta as separate node attributes', async () => {
    current = await makeEditor('```mindmap lr\n- a\n```', [codeBlockWithMeta])
    const [{ node }] = findNodes(current.view.state.doc, 'code_block')
    expect(node.attrs).toMatchObject({ language: 'mindmap', meta: 'lr' })
  })

  it('serializes a meta set on the node', async () => {
    current = await makeEditor('```mindmap\n- a\n```', [codeBlockWithMeta])
    const { view } = current
    const [{ pos }] = findNodes(view.state.doc, 'code_block')
    view.dispatch(view.state.tr.setNodeAttribute(pos, 'meta', 'rl'))
    expect(current.serialize().trim()).toBe('```mindmap rl\n- a\n```')
  })
})
