import { describe, it, expect, afterEach } from 'vitest'
import { waitFor } from '@testing-library/react'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { codeColors } from './codeColors'

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [codeColors].flat())
  return env
}

const coloured = (view) => [...view.dom.querySelectorAll('pre code span[style*="--shiki"]')]

describe('code colours', () => {
  it('colours a code block in a language the page highlights', async () => {
    const { view } = await editorWith('```python\ndef f(x):\n    return x\n```')
    await waitFor(() => expect(coloured(view).length).toBeGreaterThan(0), { timeout: 5000 })
    expect(coloured(view).map((s) => s.textContent).join('')).toContain('def')
  })

  it('leaves a block without a known language alone', async () => {
    const { view } = await editorWith('```\nplain text\n```\n\n```mermaid\ngraph TD\n```')
    await new Promise((r) => setTimeout(r, 300))
    expect(coloured(view)).toHaveLength(0)
  })

  it('recolours after the code is edited', async () => {
    const { view } = await editorWith('```python\nx = 1\n```')
    await waitFor(() => expect(coloured(view).length).toBeGreaterThan(0), { timeout: 5000 })
    view.dispatch(view.state.tr.insertText('def g(): pass\n', 1))
    await waitFor(() => expect(coloured(view).map((s) => s.textContent).join('')).toContain('def'), { timeout: 5000 })
  })

  it('does not change the markdown', async () => {
    const md = '```python\nx = 1\n```'
    const { view, serialize } = await editorWith(md)
    await waitFor(() => expect(coloured(view).length).toBeGreaterThan(0), { timeout: 5000 })
    expect(serialize().trim()).toBe(md)
  })
})
