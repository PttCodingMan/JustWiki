import { describe, it, expect, afterEach, vi } from 'vitest'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { wideBlocks, syncWideBlocks } from './wideBlocks'

// jsdom 不排版也不載入圖片：頁邊放不放得出來、表格和圖要多寬都在測試裡指定
const margin = vi.hoisted(() => ({ theme: true, natural: new Map() }))
vi.mock('../../lib/blockWidth', async (importOriginal) => ({
  ...(await importOriginal()),
  marginAvailable: () => margin.theme,
  // 只有放圖的段落量得到寬度，和真的 naturalWidth 一樣
  naturalWidth: (el) => (el.tagName === 'P' && !el.querySelector('img') ? 0 : margin.natural.get(el.tagName) ?? 0),
}))

let env
afterEach(async () => {
  await env?.destroy()
  env = null
  margin.theme = true
  margin.natural.clear()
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
  env = await makeEditor(markdown, [wideBlocks], { preset: [commonmark, gfm] })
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

  it('drops the marks when the margin cannot appear', async () => {
    const view = await editor('```\nlong\n```')
    layout(view, [900])
    syncWideBlocks(view)
    margin.theme = false
    expect(syncWideBlocks(view)).toBeNull()
    expect(wideOnes(view)).toEqual([false])
  })

  it('leaves Mermaid code out when no diagram is drawn after it', async () => {
    const view = await editor('```mermaid\ngraph LR; A-->B\n```')
    layout(view, [900])
    expect(syncWideBlocks(view)).toEqual([])
    expect(wideOnes(view)).toEqual([false])
  })

  it('marks a table and a lone image wider than the text', async () => {
    const view = await editor('| a | b |\n|---|---|\n| 1 | 2 |\n\n![wide](/w.png)\n\ntext')
    layout(view, [])
    margin.natural.set('TABLE', 900).set('P', 1400)
    expect(syncWideBlocks(view)).toBeNull()
    const marked = [...view.dom.querySelectorAll(':scope > .is-wide')].map((el) => el.tagName)
    expect(marked).toEqual(['TABLE', 'P'])
    expect(syncWideBlocks(view).map((el) => el.tagName)).toEqual(['TABLE', 'P'])
  })

  it('leaves a table and an image that fit or nearly fit the text alone', async () => {
    const view = await editor('| a | b |\n|---|---|\n| 1 | 2 |\n\n![small](/s.png)')
    layout(view, [])
    margin.natural.set('TABLE', 600).set('P', 680)
    expect(syncWideBlocks(view)).toEqual([])
  })

  it('still marks a code block only a little too wide, since code scrolls instead of shrinking', async () => {
    const view = await editor('```\nlong\n```')
    layout(view, [620])
    expect(syncWideBlocks(view)).toBeNull()
    expect(wideOnes(view)).toEqual([true])
  })
})
