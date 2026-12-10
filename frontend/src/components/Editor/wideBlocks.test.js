import { describe, it, expect, afterEach, vi } from 'vitest'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { wideBlocks, syncWideBlocks } from './wideBlocks'

const margin = vi.hoisted(() => ({ notes: true }))
vi.mock('../../lib/sidenotes', () => ({ hasMarginNotes: () => margin.notes }))

let env
afterEach(async () => {
  await env?.destroy()
  env = null
  margin.notes = true
})

// jsdom 不排版：給正文欄 600px，再指定每個程式碼區塊內容的實際寬度
function layout(view, codeWidths) {
  Object.defineProperty(view.dom, 'clientWidth', { value: 600, configurable: true })
  view.dom.querySelectorAll(':scope > pre > code').forEach((code, i) => {
    Object.defineProperty(code, 'scrollWidth', { value: codeWidths[i], configurable: true })
  })
}

const wideOnes = (view) => [...view.dom.querySelectorAll(':scope > pre')].map((pre) => pre.classList.contains('is-wide'))

async function editor(markdown) {
  env = await makeEditor(markdown, [wideBlocks])
  return env.view
}

describe('wide code blocks in the editor', () => {
  it('marks a code block wider than the text with a decoration, then leaves it alone', async () => {
    const view = await editor('```\nlong\n```\n\n```\nshort\n```')
    layout(view, [900, 300])
    const doc = view.state.doc
    expect(syncWideBlocks(view)).toBeNull()
    expect(wideOnes(view)).toEqual([true, false])
    expect(view.state.doc).toBe(doc)

    layout(view, [900, 300])
    const state = view.state
    expect(syncWideBlocks(view)).toEqual([view.dom.querySelector(':scope > pre')])
    expect(view.state).toBe(state)
  })

  it('keeps a marked block marked once it has widened', async () => {
    const view = await editor('```\nlong\n```')
    layout(view, [900])
    syncWideBlocks(view)
    // .is-wide 讓區塊伸進頁邊，內容寬度不變，判斷不能因此翻回去
    Object.defineProperty(view.dom.querySelector('pre > code'), 'clientWidth', { value: 900, configurable: true })
    layout(view, [900])
    expect(syncWideBlocks(view)).not.toBeNull()
    expect(wideOnes(view)).toEqual([true])
  })

  it('drops the marks when the notes leave the margin', async () => {
    const view = await editor('```\nlong\n```')
    layout(view, [900])
    syncWideBlocks(view)
    margin.notes = false
    expect(syncWideBlocks(view)).toBeNull()
    expect(wideOnes(view)).toEqual([false])
  })

  it('leaves Mermaid blocks out, as the page draws them as diagrams', async () => {
    const view = await editor('```mermaid\ngraph LR; A-->B\n```')
    layout(view, [900])
    expect(syncWideBlocks(view)).toEqual([])
    expect(wideOnes(view)).toEqual([false])
  })
})
