import { test, expect } from '@playwright/test'
import { createPage, useTheme, openEditor } from './helpers.js'

// 筆記本主題在寬螢幕上：正文字級隨視窗放大（行寬仍是 36 字），放不下正文寬度的表格、圖片、圖表延伸到頁邊

const origin = () => ({ Origin: test.info().project.use.baseURL })

// 指定大小的 PNG：用瀏覽器畫一張再截圖，不必在 repo 放測試圖檔
async function uploadImage(browser, page, width, height) {
  const canvas = await browser.newPage({ viewport: { width, height } })
  await canvas.setContent('<body style="margin:0;background:linear-gradient(90deg,#456,#abc)"></body>')
  const buffer = await canvas.screenshot()
  await canvas.close()
  const res = await page.request.post('/api/media/upload', {
    headers: origin(),
    multipart: { file: { name: `${width}x${height}.png`, mimeType: 'image/png', buffer } },
  })
  if (!res.ok()) throw new Error(`upload failed: ${res.status()} ${await res.text()}`)
  return (await res.json()).url
}

const PROSE = '這段文字用來確認正文的行寬。'.repeat(12)
const columns = (n, cell) => {
  const head = Array.from({ length: n }, (_, i) => `欄位${i + 1}`)
  return `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n| ${head.map(() => cell).join(' | ')} |`
}
const WIDE_TABLE = columns(12, '一些比較長的內容')
const NARROW_TABLE = columns(2, '短')
const WIDE_MERMAID = '```mermaid\nflowchart LR\n  A[開始很長的節點名稱] --> B[第二個很長的節點名稱] --> C[第三個很長的節點名稱] --> D[第四個很長的節點名稱] --> E[結束]\n```'
// 比正文寬得多和只寬一點的圖：前者延伸到頁邊，後者縮一點留在正文欄
const MEDIUM_MERMAID = '```mermaid\nflowchart LR\n  A[第一步驟] --> B[第二步驟] --> C[第三步驟] --> D[第四步驟] --> E[第五步驟] --> F[完成]\n```'
const SLIGHT_MERMAID = '```mermaid\nflowchart LR\n  A[第一步驟] --> B[第二步驟] --> C[第三步驟] --> D[第四步驟] --> E[完成]\n```'
const WIDE_MINDMAP = '```mindmap lr\n# 中心主題寫得很長很長\n## 第一層的分支寫得很長很長\n### 第二層的子節點寫得很長很長\n#### 第三層的子節點寫得很長很長\n##### 第四層的子節點寫得很長很長\n```'

const wideWidth = (size) => size * 36 + size * 36 / 17 + size * 184 / 17

async function open(page, width, slug) {
  await page.setViewportSize({ width, height: 1200 })
  await page.goto(`/page/${slug}`)
  await page.locator('[data-reading-body] .markdown-viewer').waitFor()
}

// 圖畫完之後才決定要不要延伸到頁邊，寬度會再變一次；連續兩次量到一樣才算定下來
async function settledBoxes(page, rootSel) {
  let last = null
  await expect.poll(async () => {
    const now = JSON.stringify(await blockBoxes(page, rootSel))
    const same = now === last
    last = now
    return same
  }, { intervals: [250] }).toBe(true)
  return JSON.parse(last)
}

// 每個最外層區塊相對於正文第一段的左緣與寬度
function blockBoxes(page, rootSel) {
  return page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel)
    const text = root.querySelector(':scope > p').getBoundingClientRect()
    const pick = {
      table: ':scope > :is(.table-wrap, table)',
      image: ':scope > p:has(img:not(.ProseMirror-separator))',
      mermaid: ':scope > .mermaid-block',
      mindmap: ':scope > .mindmap-block',
    }
    const out = {}
    for (const [name, sel] of Object.entries(pick)) {
      out[name] = [...root.querySelectorAll(sel)].map((el) => {
        const r = el.getBoundingClientRect()
        const img = el.querySelector('img:not(.ProseMirror-separator)')
        return {
          left: Math.round(r.left - text.left),
          right: Math.round(r.right - text.left),
          width: Math.round(r.width),
          // 圖本身的寬度，不含相框的內距
          img: img ? Math.round(img.getBoundingClientRect().width - parseFloat(getComputedStyle(img).paddingLeft) - parseFloat(getComputedStyle(img).paddingRight)) : null,
        }
      })
    }
    return { textWidth: Math.round(text.width), fontSize: parseFloat(getComputedStyle(root).fontSize), blocks: out }
  }, rootSel)
}

const VIEWER = '[data-reading-body] .markdown-viewer'

// 站台的 CSP 不允許 eval，waitForFunction 不能用
const imagesLoaded = (page, rootSel) => expect.poll(() => page.evaluate((sel) =>
  [...document.querySelectorAll(`${sel} img:not(.ProseMirror-separator)`)].every((i) => i.complete && i.naturalWidth > 0), rootSel)).toBe(true)

test.describe('reading size on wide screens', () => {
  for (const [width, size] of [[1440, 17], [1920, 17], [2240, 19], [2560, 21], [3440, 21]]) {
    test(`journal text is ${size}px with a 36-character line at ${width}px`, async ({ page }) => {
      const slug = await createPage(page, `Size ${width}`, `${PROSE}\n\n${PROSE}\n`)
      await useTheme(page, 'journal')
      await open(page, width, slug)
      const m = await blockBoxes(page, VIEWER)
      expect(m.fontSize).toBeCloseTo(size, 1)
      expect(Math.abs(m.textWidth - size * 36)).toBeLessThanOrEqual(1)
    })
  }

  test('lamplight grows the same way', async ({ page }) => {
    const slug = await createPage(page, 'Size lamplight', `${PROSE}\n`)
    await useTheme(page, 'lamplight')
    await open(page, 2560, slug)
    expect((await blockBoxes(page, VIEWER)).fontSize).toBeCloseTo(21, 1)
  })

  test('the plain theme keeps its size', async ({ page }) => {
    const slug = await createPage(page, 'Size plain', `${PROSE}\n`)
    await useTheme(page, 'plain')
    await open(page, 2560, slug)
    expect((await blockBoxes(page, VIEWER)).fontSize).toBeCloseTo(17, 1)
  })

  test('the margin and its notes grow with the text, the interface does not', async ({ page }) => {
    const slug = await createPage(page, 'Size notes', `${PROSE}[^1]\n\n${PROSE}\n\n[^1]: 側注的文字。\n`)
    await useTheme(page, 'journal')
    const measure = async (width) => {
      await open(page, width, slug)
      return page.evaluate(() => {
        const note = document.querySelector('[data-reading-body] .sidenote')
        const r = note.getBoundingClientRect()
        const p = document.querySelector('[data-reading-body] .markdown-viewer > p').getBoundingClientRect()
        return {
          noteWidth: r.width,
          noteFont: parseFloat(getComputedStyle(note).fontSize),
          gap: r.left - p.right,
          railFont: parseFloat(getComputedStyle(document.querySelector('.page-frame--reading > aside button')).fontSize),
        }
      })
    }
    const base = await measure(1920)
    const wide = await measure(2560)
    expect(base.noteWidth).toBeCloseTo(184, 0)
    expect(wide.noteWidth).toBeCloseTo(184 * 21 / 17, 0)
    expect(wide.noteFont).toBeCloseTo(13 * 21 / 17, 1)
    expect(wide.gap).toBeCloseTo(base.gap * 21 / 17, 0)
    expect(wide.railFont).toBe(base.railFont)
  })

  // 寬度差 0.02px，剛好排滿 36 字的一行在編輯器就會少一個字、提早換行，所以比未取整數的寬度
  for (const width of [2240, 2333, 2560]) {
    test(`the editor sets the text at exactly the same size and width with margin notes (${width}px)`, async ({ page }) => {
      const slug = await createPage(page, `Size editor ${width}`, `${PROSE}[^1]\n\n${PROSE}\n\n[^1]: 側注。\n`)
      const exact = (sel) => page.evaluate((sel) => {
        const p = document.querySelector(sel).querySelector(':scope > p')
        return { width: p.getBoundingClientRect().width, font: getComputedStyle(p).fontSize }
      }, sel)
      await useTheme(page, 'journal')
      await open(page, width, slug)
      const onPage = await exact(VIEWER)
      await openEditor(page, slug)
      const inEditor = await exact('.ProseMirror')
      expect(inEditor).toEqual(onPage)
    })
  }
})

test.describe('wide blocks reach into the margin', () => {
  let slug
  let smallSlug
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage({ storageState: test.info().project.use.storageState, baseURL: test.info().project.use.baseURL })
    const wideImg = await uploadImage(browser, page, 1400, 300)
    const midImg = await uploadImage(browser, page, 700, 200)
    const smallImg = await uploadImage(browser, page, 300, 200)
    slug = await createPage(page, 'Wide blocks', [
      PROSE,
      `![wide](${wideImg})`,
      `![mid](${midImg})`,
      `![small](${smallImg})`,
      `![sized](${wideImg}){width=40%}`,
      `${PROSE.slice(0, 40)}![wrapped](${wideImg}){.wrap-right width=40%}${PROSE}`,
      WIDE_TABLE,
      NARROW_TABLE,
      WIDE_MERMAID,
      WIDE_MINDMAP,
      MEDIUM_MERMAID,
      SLIGHT_MERMAID,
      PROSE,
    ].join('\n\n') + '\n')
    smallSlug = await createPage(page, 'Narrow blocks', `${PROSE}\n\n![small](${smallImg})\n\n${NARROW_TABLE}\n\n${PROSE}\n`)
    await page.close()
  })

  test('at 2560px each wide block spans the text and the margin, the rest stay in the column', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 2560, slug)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
    await expect(page.locator(`${VIEWER} .mindmap-block svg`)).toBeVisible()
    await imagesLoaded(page, VIEWER)
    const wide = wideWidth(21)
    await expect.poll(async () => (await blockBoxes(page, VIEWER)).blocks.table[0].width).toBeGreaterThan(wide - 2)
    const { textWidth, blocks } = await blockBoxes(page, VIEWER)
    expect(textWidth).toBe(756)

    const [big, mid, small, sized, wrapped] = blocks.image
    expect(big.width).toBeCloseTo(wide, -1)
    expect(big.img).toBeLessThanOrEqual(Math.ceil(wide))
    expect(big.img).toBeGreaterThan(textWidth)
    expect(mid.img, 'never wider than the picture itself').toBeLessThanOrEqual(700)
    expect(mid.img).toBeGreaterThan(textWidth - 60)
    expect(small.width).toBe(textWidth)
    expect(sized.width).toBe(textWidth)
    expect(wrapped.width).toBe(textWidth)

    expect(blocks.table[0].left).toBe(0)
    expect(Math.abs(blocks.table[0].width - wide)).toBeLessThanOrEqual(2)
    expect(blocks.table[1].width).toBe(textWidth)
    expect(Math.abs(blocks.mermaid[0].width - wide)).toBeLessThanOrEqual(2)
    expect(Math.abs(blocks.mindmap[0].width - wide)).toBeLessThanOrEqual(2)
  })

  test('a diagram box is as wide as the text or reaches the margin edge, nothing in between', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 2560, slug)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`)).toHaveCount(3)
    const boxes = await page.evaluate(() => [...document.querySelectorAll('[data-reading-body] .markdown-viewer > :is(.mermaid-block, .mindmap-block)')].map((block) => {
      const svg = block.querySelector('svg')
      const s = getComputedStyle(block)
      const inset = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + parseFloat(s[k]), 0)
      return { width: block.getBoundingClientRect().width, natural: svg.viewBox.baseVal.width + inset }
    }))
    const text = 756
    const wide = wideWidth(21)
    expect(boxes.length).toBe(4)
    for (const b of boxes) {
      const expected = b.natural > text * 1.15 ? wide : text
      expect(Math.abs(b.width - expected), JSON.stringify(b)).toBeLessThanOrEqual(2)
    }
    const between = (lo, hi) => boxes.some((b) => b.natural > lo && b.natural < hi)
    expect(between(text * 1.15, wide), 'a diagram between 115% of the text and the margin edge').toBe(true)
    expect(between(text, text * 1.15), 'a diagram just over the text').toBe(true)
  })

  test('wide blocks stop short of the right rail', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 2560, slug)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
    const gap = await page.evaluate(() => {
      const rail = document.querySelector('.page-frame--reading > aside').getBoundingClientRect()
      const right = Math.max(...[...document.querySelectorAll('[data-reading-body] .markdown-viewer > *')].map((el) => el.getBoundingClientRect().right))
      return rail.left - right
    })
    expect(gap).toBeGreaterThanOrEqual(40)
  })

  // 正文欄一律留著頁邊，沒有寬區塊的頁面頁邊空著：整組照樣置中，正文還是 36 字寬
  test('a page with nothing wide keeps the text at the measure and the margin empty', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 2560, smallSlug)
    const m = await page.evaluate(() => {
      const main = document.querySelector('.page-frame--reading').closest('main')
      const column = document.querySelector('[data-reading-body]').getBoundingClientRect()
      const text = document.querySelector('[data-reading-body] .markdown-viewer').getBoundingClientRect()
      const rail = document.querySelector('.page-frame--reading > aside').getBoundingClientRect()
      const mr = main.getBoundingClientRect()
      return { left: column.left - mr.left, right: mr.right - (main.offsetWidth - main.clientWidth) - rail.right, width: text.width }
    })
    expect(Math.abs(m.left - m.right)).toBeLessThanOrEqual(4)
    expect(Math.round(m.width)).toBe(756)
  })

  // 1280 寬時正文欄加上頁邊也不到 48rem，頁邊出不來：寬區塊不該讓正文欄變寬、整組重新置中
  test('where the margin cannot appear, wide blocks leave the column where it was (1280px)', async ({ page }) => {
    const textBox = async (s) => {
      await open(page, 1280, s)
      await expect(page.locator(`${VIEWER} > p`).first()).toBeVisible()
      return page.evaluate(() => {
        const r = document.querySelector('[data-reading-body] .markdown-viewer > p').getBoundingClientRect()
        return { left: r.left, width: r.width, wide: document.querySelectorAll('[data-reading-body] .is-wide').length }
      })
    }
    await useTheme(page, 'journal')
    const plain = await textBox(smallSlug)
    const withWide = await textBox(slug)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
    const settled = await page.evaluate(() => ({
      left: document.querySelector('[data-reading-body] .markdown-viewer > p').getBoundingClientRect().left,
      wide: document.querySelectorAll('[data-reading-body] .is-wide').length,
    }))
    expect(settled.wide).toBe(0)
    expect(settled.left).toBe(plain.left)
    expect(withWide.width).toBe(plain.width)
  })

  test('where the margin fits, wide blocks reach into it (1440px)', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 1440, slug)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
    await expect(page.locator(`${VIEWER} > .table-wrap.is-wide`)).toHaveCount(1)
    const reach = await page.locator(`${VIEWER} > .table-wrap.is-wide`).evaluate((t) => t.getBoundingClientRect().width - t.parentElement.querySelector(':scope > p').getBoundingClientRect().width)
    expect(reach).toBeGreaterThan(100)
  })

  for (const [theme, width] of [['journal', 900], ['plain', 2560]]) {
    test(`nothing reaches out of the column (${theme}, ${width}px)`, async ({ page }) => {
      await useTheme(page, theme)
      await open(page, width, slug)
      await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
      const { textWidth, blocks } = await blockBoxes(page, VIEWER)
      for (const list of Object.values(blocks)) {
        for (const b of list) expect(b.right).toBeLessThanOrEqual(textWidth + 1)
      }
    })
  }

  test('wide blocks never cover a margin note', async ({ page }) => {
    const noted = await createPage(page, 'Wide with notes', `${PROSE}[^a]\n\n${WIDE_TABLE}\n\n短句[^b]\n\n${WIDE_MERMAID}\n\n${PROSE}\n\n[^a]: ${'第一則側注寫得比較長，'.repeat(4)}\n[^b]: 第二則側注。\n`)
    await useTheme(page, 'journal')
    await open(page, 2560, noted)
    await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
    await expect.poll(() => page.locator(`${VIEWER} > .table-wrap`).evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(wideWidth(21) - 2)
    const overlaps = await page.evaluate(() => {
      const root = document.querySelector('[data-reading-body] .markdown-viewer')
      const boxes = [...root.querySelectorAll(':scope > :is(.table-wrap, .mermaid-block)')].map((el) => el.getBoundingClientRect())
      return [...root.querySelectorAll('.sidenote')].flatMap((n) => {
        const r = n.getBoundingClientRect()
        return boxes.filter((b) => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom).map(() => n.textContent.slice(0, 10))
      })
    })
    expect(overlaps).toEqual([])
  })

  test('the editor gives each block the same width as the page', async ({ page }) => {
    await useTheme(page, 'journal')
    await open(page, 2560, slug)
    // 三張圖各自非同步畫完，最後一張先好的時候前面的可能還沒畫、還沒判斷要不要延伸到頁邊
    await expect(page.locator(`${VIEWER} .mermaid-block svg`)).toHaveCount(3)
    await imagesLoaded(page, VIEWER)
    await expect.poll(async () => (await blockBoxes(page, VIEWER)).blocks.table[0].width).toBeGreaterThan(wideWidth(21) - 2)
    const onPage = await settledBoxes(page, VIEWER)

    await openEditor(page, slug)
    await expect(page.locator('.ProseMirror .mermaid-block svg')).toHaveCount(3)
    await expect(page.locator('.ProseMirror .mindmap-block svg')).toBeVisible()
    await imagesLoaded(page, '.ProseMirror')
    await expect.poll(async () => (await blockBoxes(page, '.ProseMirror')).blocks.table[0].width).toBeGreaterThan(wideWidth(21) - 2)
    const inEditor = await settledBoxes(page, '.ProseMirror')

    expect(inEditor.textWidth).toBe(onPage.textWidth)
    for (const name of ['table', 'image', 'mermaid', 'mindmap']) {
      expect(inEditor.blocks[name].length).toBe(onPage.blocks[name].length)
      inEditor.blocks[name].forEach((b, i) => {
        expect(Math.abs(b.width - onPage.blocks[name][i].width), `${name} ${i}: ${b.width} vs ${onPage.blocks[name][i].width}`).toBeLessThanOrEqual(2)
      })
    }
  })

  for (const width of [1024, 1440, 2560, 3440]) {
    test(`the page never scrolls sideways at ${width}px`, async ({ page }) => {
      await useTheme(page, 'journal')
      await open(page, width, slug)
      await expect(page.locator(`${VIEWER} .mermaid-block svg`).last()).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }
})

// 量表格寬度時若碰到 ProseMirror 的 DOM，它會重畫區塊、重畫又觸發排版，一直重來
test('wide blocks in the editor are not redrawn while nothing changes', async ({ page, browser }) => {
  const img = await uploadImage(browser, page, 1400, 300)
  const slug = await createPage(page, 'Idle wide blocks', `${PROSE}\n\n![wide](${img})\n\n${WIDE_TABLE}\n\n${WIDE_MERMAID}\n\n${PROSE}\n`)
  await useTheme(page, 'journal')
  await page.setViewportSize({ width: 2560, height: 1200 })
  await openEditor(page, slug)
  await expect(page.locator('.ProseMirror > table.is-wide')).toHaveCount(1)
  await expect(page.locator('.ProseMirror > p.is-wide')).toHaveCount(1)
  await expect(page.locator('.ProseMirror > pre.is-wide + .mermaid-block')).toHaveCount(1)
  await page.locator('.ProseMirror > p').last().click()
  const rebuilt = await page.locator('.ProseMirror').evaluate((root) => new Promise((done) => {
    let count = 0
    const observer = new MutationObserver((records) => {
      for (const r of records) count += [...r.addedNodes].filter((n) => ['TABLE', 'P', 'PRE', 'DIV'].includes(n.nodeName)).length
    })
    observer.observe(root, { childList: true, subtree: true })
    setTimeout(() => { observer.disconnect(); done(count) }, 2000)
  }))
  expect(rebuilt).toBe(0)
})
