import { test, expect } from '@playwright/test'
import { createPage, guideSource, useTheme } from './helpers.js'
import { uploadCoffee, collectErrors, horizontalOverflow, expectImagesLoaded, fullUnless } from './layout-helpers.js'

// 閱讀端版面：繞圖與傾斜的圖片、側注、歡迎信、編輯與閱讀同一個正文框，四種主題在桌機到手機寬度下都不橫向捲動

const THEMES = ['journal', 'lamplight', 'plain', 'plain-dark']
const NOTEBOOK = new Set(['journal', 'lamplight'])
const VIEWER = '[data-reading-body] .markdown-viewer'

// 中英混排、三則註、繞圖、表格、超長程式碼行、提示框與旋轉的圖：一頁看完排版會碰到的情況
const sample = (img) => `這份樣張用來檢查排版。JustWiki 在 2026 年 12 月改版後，中文與 English 之間會自動留出約四分之一字寬的間距[^space]，標點擠壓也交給瀏覽器處理。

![晨光](${img}){.wrap-right width=40% tilt=3}

長段落用來看行長與左右對齊：新同事第一天打開舊頁面，發現前輩留下的筆記寫得仔細，連 API token 的用途、部署時要注意的 migration 順序都有記錄[^note2]。她一頁一頁讀完，在最底下補了一行給下一個人。隔天早上，前輩改了那一頁，回答她的問題。這段文字故意寫長一點，讓繞圖的效果可以看得出來，也讓兩端對齊的效果在寬欄位時顯現。

> 引用文字會用手寫字體，像抄在筆記本裡的一段話。*強調的中文* 保持直立，*English italic* 仍是斜體。

| 項目 | 數量 | 單價 |
|---|---:|---:|
| 筆記本 | 12 | 180 |
| 鋼筆 | 3 | 1,250 |

![咖啡](${img}){.wrap-left width=35% tilt=-4}

\`\`\`python
def very_long_function_name_for_overflow_check(argument_one, argument_two, argument_three, argument_four):
    return argument_one + argument_two + argument_three + argument_four  # 這行很長，會撐出欄寬
\`\`\`

:::tip
提示框裡的文字。
:::

最後一段，再放一個註[^last]。

![旋轉](${img}){.center width=50% rotate=90}

[^space]: 這是 text-autospace 的效果，舊瀏覽器不會有額外間距。
[^note2]: 註記應出現在右側邊欄，像紅筆眉批。
[^last]: 最後一個註，不應與前面的註重疊。
`

async function createSample(page) {
  const img = await uploadCoffee(page)
  return createPage(page, 'Typesetting sample', sample(img))
}

async function open(page, width, path) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(path)
}

// 側注由程式排進頁邊，等圖片與字型載完、位置不再變動才量
async function settledNotes(page) {
  await expectImagesLoaded(page, VIEWER)
  await page.evaluate(() => document.fonts.ready.then(() => null))
  const measure = () => page.evaluate(() => [...document.querySelectorAll('[data-reading-body] .sidenote')]
    .filter((n) => n.offsetParent)
    .map((n) => { const b = n.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom } }))
  let last = await measure()
  await expect.poll(async () => {
    const now = await measure()
    const same = JSON.stringify(now) === JSON.stringify(last)
    last = now
    return same
  }).toBe(true)
  return last
}

function overlapping(boxes) {
  const pairs = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) pairs.push([i, j])
    }
  }
  return pairs
}

test.describe('the typesetting sample in every theme', () => {
  for (const theme of THEMES) {
    for (const width of [1920, 1440, 1180, 390]) {
      // 筆記本主題的頁邊與手機版，加上一般主題把註收在頁尾
      const quick = (theme === 'journal' && (width === 1440 || width === 390)) || (theme === 'plain' && width === 1440)
      test(`lays out images, notes and code without sideways scrolling (${theme}, ${width}px)`, fullUnless(quick), async ({ page }) => {
        const slug = await createSample(page)
        const errors = collectErrors(page)
        await useTheme(page, theme)
        await open(page, width, `/page/${slug}`)
        await page.locator(VIEWER).waitFor()
        const notes = await settledNotes(page)

        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
        expect(overlapping(notes), JSON.stringify(notes)).toEqual([])

        const info = await page.evaluate(() => {
          const viewer = document.querySelector('[data-reading-body] .markdown-viewer').getBoundingClientRect()
          const endList = document.querySelector('[data-reading-body] .footnotes')
          return {
            viewerLeft: viewer.left,
            endListVisible: !!endList?.offsetParent,
            floats: [...document.querySelectorAll('[data-reading-body] .markdown-viewer .jw-img')].map((s) => getComputedStyle(s).float),
          }
        })
        if (NOTEBOOK.has(theme) && width >= 1440) {
          expect(notes, 'each note sits in the margin').toHaveLength(3)
          for (const n of notes) expect(n.l).toBeGreaterThanOrEqual(info.viewerLeft + 100)
        }
        if (!NOTEBOOK.has(theme) || width < 1000) {
          expect(info.endListVisible, 'notes are collected at the end of the page').toBe(true)
        }
        if (width < 640) {
          expect(info.floats.length).toBe(3)
          expect(info.floats, 'on a phone images take the full width').toEqual(['none', 'none', 'none'])
        }
        expect(errors).toEqual([])
      })
    }
  }
})

// 歡迎信（每個 wiki 第一次啟動時建立的那頁）的原文，照樣建成一頁來量
const letter = guideSource('en').find((p) => p.name === 'index')

test.describe('the welcome letter in every theme', () => {
  for (const theme of THEMES) {
    for (const width of [1440, 390]) {
      const quick = theme === 'journal' && width === 1440
      test(`opens with its story photos loaded and no sideways scrolling (${theme}, ${width}px)`, fullUnless(quick), async ({ page }) => {
        const slug = await createPage(page, letter.title, letter.content)
        const errors = collectErrors(page)
        await useTheme(page, theme)
        await open(page, width, `/page/${slug}`)
        await page.locator(VIEWER).waitFor()
        await expectImagesLoaded(page, VIEWER)
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
        expect(errors).toEqual([])
      })
    }
  }
})

test.describe('the editor keeps the reading frame', () => {
  for (const width of [1920, 1280, 800]) {
    test(`the text column stays where it is on the page (${width}px)`, fullUnless(width === 1920), async ({ page }) => {
      const slug = await createSample(page)
      const errors = collectErrors(page)
      const column = (sel) => page.locator(sel).evaluate((el) => {
        const r = el.getBoundingClientRect()
        return { width: Math.round(r.width), left: Math.round(r.left) }
      })
      await useTheme(page, 'journal')
      await open(page, width, `/page/${slug}`)
      await page.locator(VIEWER).waitFor()
      const onPage = await column(VIEWER)
      await page.goto(`/page/${slug}/edit`)
      await page.locator('.ProseMirror').waitFor()
      const inEditor = await column('.ProseMirror')
      expect(Math.abs(inEditor.width - onPage.width), JSON.stringify({ onPage, inEditor })).toBeLessThanOrEqual(4)
      expect(Math.abs(inEditor.left - onPage.left), JSON.stringify({ onPage, inEditor })).toBeLessThanOrEqual(4)
      expect(errors).toEqual([])
    })
  }
})

test.describe('other pages fit the screen', () => {
  // 等到各頁的內容（不只是標題）出現才量：清單載入後才可能撐寬
  const ROUTES = [
    ['/', VIEWER],
    ['/admin', 'main h1'],
    ['/profile', 'main h1'],
    ['/activity', 'main a[href^="/page/"]'],
    ['/search?q=JustWiki', 'main a[href^="/page/"]'],
    ['/new', 'main h1'],
  ]
  for (const width of [1920, 390]) {
    test(`home, admin, profile, activity, search and new page never scroll sideways (${width}px)`, async ({ page }) => {
      const errors = collectErrors(page)
      const overflow = {}
      await useTheme(page, 'journal')
      for (const [path, ready] of ROUTES) {
        await open(page, width, path)
        await page.locator(ready).first().waitFor()
        overflow[path] = await horizontalOverflow(page)
      }
      expect(Object.entries(overflow).filter(([, px]) => px > 0)).toEqual([])
      expect(errors).toEqual([])
    })
  }
})
