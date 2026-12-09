import { describe, it, expect, afterEach, vi } from 'vitest'
import { codeBlockWithMeta } from './codeBlockMeta'
import { codeLanguage } from './codeLanguage'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

const LABELS = { language: 'Code language', plain: 'plain text' }

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editor(markdown) {
  env = await makeEditor(markdown, [codeBlockWithMeta, codeLanguage(LABELS)])
  return env
}

const fields = () => [...env.root.querySelectorAll('pre input.code-lang')]
const language = (i = 0) => findNodes(env.view.state.doc, 'code_block')[i].node.attrs.language
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))

function retype(field, value) {
  field.focus()
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('code block language field', () => {
  it('shows each code block\'s language where the reader will see it', async () => {
    await editor('```python\nprint(1)\n```\n\n```\nplain\n```')
    expect(fields().map((f) => f.value)).toEqual(['python', ''])
    expect(fields()[0].getAttribute('aria-label')).toBe('Code language')
    expect(fields()[1].placeholder).toBe('plain text')
  })

  it('offers the languages the viewer can highlight', async () => {
    await editor('```\nx\n```')
    const options = [...document.getElementById(fields()[0].getAttribute('list')).options].map((o) => o.value)
    expect(options).toEqual(expect.arrayContaining(['python', 'javascript', 'sql', 'mermaid']))
  })

  it('Enter saves the new language into the fence and returns to the code', async () => {
    const { view, serialize } = await editor('```python\nprint(1)\n```')
    const focus = vi.spyOn(view, 'focus')
    retype(fields()[0], 'Rust')
    key(fields()[0], 'Enter')
    expect(language()).toBe('rust')
    expect(serialize().trim()).toBe('```rust\nprint(1)\n```')
    expect(focus).toHaveBeenCalled()
    expect(fields()[0].value).toBe('rust')
  })

  it('ignores the blur of a field that a saved change has already replaced', async () => {
    const { view } = await editor('intro\n\n```python\nprint(1)\n```')
    const old = fields()[0]
    retype(old, 'rust')
    key(old, 'Enter')
    const saved = view.state.doc
    // The browser fires blur on the old field as it is removed from the page
    view.dispatch(view.state.tr.delete(1, 6))
    expect(() => old.dispatchEvent(new Event('blur'))).not.toThrow()
    expect(findNodes(view.state.doc, 'code_block')[0].node.eq(findNodes(saved, 'code_block')[0].node)).toBe(true)
  })

  it('saves when the field loses focus', async () => {
    await editor('```\nx\n```')
    retype(fields()[0], 'sql')
    fields()[0].dispatchEvent(new Event('blur'))
    expect(language()).toBe('sql')
  })

  it('clearing the field makes the block plain text', async () => {
    const { serialize } = await editor('```python\nprint(1)\n```')
    retype(fields()[0], '  ')
    key(fields()[0], 'Enter')
    expect(language()).toBe('')
    expect(serialize().trim()).toBe('```\nprint(1)\n```')
  })

  it('keeps only the first word, since the rest of a fence line is not the language', async () => {
    await editor('```\nx\n```')
    retype(fields()[0], 'js title="a"')
    key(fields()[0], 'Enter')
    expect(language()).toBe('js')
  })

  it('Escape puts the old language back', async () => {
    const { view } = await editor('```python\nprint(1)\n```')
    const before = view.state.doc
    retype(fields()[0], 'ru')
    key(fields()[0], 'Escape')
    expect(fields()[0].value).toBe('python')
    expect(view.state.doc.eq(before)).toBe(true)
  })

  it('changes only the block it belongs to', async () => {
    await editor('```python\na\n```\n\ntext\n\n```js\nb\n```')
    retype(fields()[1], 'go')
    key(fields()[1], 'Enter')
    expect([language(0), language(1)]).toEqual(['python', 'go'])
  })

  it('leaves mindmap blocks, which are drawn instead of shown as code, without a field', async () => {
    await editor('```mindmap\n# A\n```')
    expect(fields()).toEqual([])
  })
})
