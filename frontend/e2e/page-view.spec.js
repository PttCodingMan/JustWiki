import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createPage } from './helpers.js'
import { collectProblems, freshContext, test, uploadFile } from './ui/lib.js'

// 檢視頁畫出頁面內容：數學、Mermaid、提示框、表格、便利貼、傾斜的相片

// 導覽頁用的那張咖啡機照片，就是原本手動腳本用的測試圖
const PHOTO = new URL('../../backend/app/seed/welcome/media/guide-story-coffee-machine.jpg', import.meta.url)

const RICH = `# 標題一

這是端對端測試頁面，中文詞彙「測試蘋果香蕉」。

:::info
提示區塊
:::

$$E=mc^2$$

\`\`\`mermaid
flowchart LR
  A[開始] --> B{判斷} --> C[結束]
\`\`\`

| a | b |
|---|---|
| 1 | 2 |
`

const VIEWER = '[data-reading-body] .markdown-viewer'

const STICKY_NOTES = `:::sticky
右邊的便利貼
:::

:::sticky left
左邊的便利貼
:::
`

// 兩張靠左繞文的相片，第二張傾斜。前面不放便利貼：靠左的便利貼會把第一張推開，兩張就比不出差別
async function photos(page) {
  const photo = await uploadFile(page, 'photo.jpg', 'image/jpeg', await readFile(PHOTO))
  return `![平放](${photo}){.wrap-left width=35%}

${'段落文字。'.repeat(40)}

![傾斜](${photo}){.wrap-left width=35% tilt=-4}

${'段落文字。'.repeat(40)}
`
}

const imagesLoaded = (locator) => expect.poll(() => locator.locator('img').evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true)

// 有標題才會出現目錄按鈕；夠長才捲得動
const LONG_WITH_HEADINGS = `## 第一節\n\n${'段落文字。'.repeat(120)}\n\n## 第二節\n\n${'段落文字。'.repeat(120)}\n\n- 最後一項\n`

// 捲到底後，最後一個內容區塊的下緣到目錄按鈕上緣的距離；負的代表按鈕蓋住了內容。
// 應用程式裡捲動的是 <main>，公開頁捲動的是整份文件
async function clearanceAboveTocButton(page, contentSel) {
  const fab = page.locator('.toc-fab')
  await fab.waitFor()
  return page.evaluate((sel) => {
    for (const el of [document.scrollingElement, ...document.querySelectorAll('main')]) el.scrollTop = el.scrollHeight
    const last = [...document.querySelectorAll(sel)].at(-1).getBoundingClientRect().bottom
    return document.querySelector('.toc-fab').getBoundingClientRect().top - last
  }, contentSel)
}

test.describe('page view', () => {
  test('draws math, Mermaid diagrams, callouts and tables', async ({ page }) => {
    const slug = await createPage(page, 'Rendering', RICH)
    await page.goto(`/page/${slug}`)
    const viewer = page.locator(VIEWER)
    await expect(viewer.locator('.katex').first()).toBeVisible()
    // 節點比整張圖晚畫好，等到標籤出現才算畫完
    const diagram = viewer.locator('.mermaid-block svg')
    await expect(diagram).toContainText('開始')
    await expect(diagram).toContainText('結束')
    const fill = await diagram.locator('.node rect, .node polygon').first().evaluate((n) => getComputedStyle(n).fill)
    expect(fill).toMatch(/^rgb/)
    await expect(viewer.locator('[class*="callout"]').first()).toContainText('提示區塊')
    await expect(viewer.locator('table')).toHaveCount(1)
  })

  test('sticky notes float on their side and each leans differently', async ({ page }) => {
    const slug = await createPage(page, 'Sticky notes', `${STICKY_NOTES}\n${'段落文字。'.repeat(40)}`)
    await page.goto(`/page/${slug}`)
    const viewer = page.locator(VIEWER)
    await expect(viewer.locator('.sticky-note--right')).toHaveCount(1)
    await expect(viewer.locator('.sticky-note--left')).toHaveCount(1)
    const tilts = await viewer.locator('.sticky-note').evaluateAll((els) => els.map((e) => getComputedStyle(e).rotate))
    expect(new Set(tilts).size).toBe(tilts.length)
  })

  test('a small tilt turns a photo in place instead of pushing it inward', async ({ page }) => {
    const slug = await createPage(page, 'Tilted photo', await photos(page))
    await page.goto(`/page/${slug}`)
    const boxes = page.locator(`${VIEWER} .jw-img`)
    await expect(boxes).toHaveCount(2)
    await imagesLoaded(page.locator(VIEWER))
    const layout = () => boxes.evaluateAll((els) => els.map((e) => ({
      left: Math.round(e.offsetLeft), marginLeft: getComputedStyle(e).marginLeft, rotate: getComputedStyle(e).rotate,
    })))
    // 繞文的位置在圖載入後才排好
    await expect.poll(async () => { const [flat, tilted] = await layout(); return tilted.left - flat.left }).toBe(0)
    const [, tilted] = await layout()
    expect(tilted.marginLeft).toBe('0px')
    expect(tilted.rotate).not.toBe('none')
  })

  test('a Markdown link to the page is listed under Linked from', async ({ page }) => {
    const target = await createPage(page, 'Link target', 'Target text.')
    const linker = await createPage(page, 'Markdown linker', `到 [目標](/page/${target})`)
    await page.goto(`/page/${target}`)
    // 側欄也有每一頁的連結，只看「連結自」區塊
    const linkedFrom = page.locator('section', { has: page.getByRole('heading', { name: /^Linked from/ }) })
    await expect(linkedFrom.locator(`a[href="/page/${linker}"]`)).toBeVisible()
  })

  test('a signed-out visitor opening a private page is sent to the login page', async ({ page, browser }) => {
    const slug = await createPage(page, 'Private page', 'Not public.')
    const context = await freshContext(browser)
    const visitor = await context.newPage()
    // 沒登入時先查公開版，私人頁回 404 是預期的
    const problems = collectProblems(visitor, [/\/api\/public\/pages\//])
    await visitor.goto(`/page/${slug}`)
    await expect(visitor).toHaveURL(/\/login/)
    expect(problems).toEqual([])
    await context.close()
  })

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

    test('the gap above Linked from is only the section spacing', async ({ page }) => {
      const target = await createPage(page, 'Linked page', LONG_WITH_HEADINGS)
      await createPage(page, 'Linking page', `[[${target}]]`)
      await page.goto(`/page/${target}`)
      const linkedFrom = page.locator('section', { has: page.getByRole('heading', { name: /^Linked from/ }) })
      await linkedFrom.waitFor()
      const { gap, spacing } = await linkedFrom.evaluate((section, viewerSel) => {
        const lastBlock = document.querySelector(viewerSel).lastElementChild
        return {
          gap: section.getBoundingClientRect().top - lastBlock.getBoundingClientRect().bottom,
          spacing: parseFloat(getComputedStyle(section).marginTop),
        }
      }, VIEWER)
      // 最後一個清單項目自己的下邊距會穿出正文，多出幾 px 是正常的
      expect(gap).toBeGreaterThanOrEqual(spacing)
      expect(gap).toBeLessThan(spacing + 16)
    })

    test('the table of contents button covers nothing at the end of a page', async ({ page }) => {
      const slug = await createPage(page, 'Long page', LONG_WITH_HEADINGS)
      await page.goto(`/page/${slug}`)
      expect(await clearanceAboveTocButton(page, 'article > *')).toBeGreaterThanOrEqual(0)
    })

    test('the table of contents button covers nothing at the end of the editor', async ({ page }) => {
      const slug = await createPage(page, 'Long page in editor', LONG_WITH_HEADINGS)
      await page.goto(`/page/${slug}/edit`)
      await page.locator('.ProseMirror').waitFor()
      expect(await clearanceAboveTocButton(page, '.ProseMirror > *')).toBeGreaterThanOrEqual(0)
    })

    test('the table of contents button covers nothing at the end of a public page', async ({ page, browser }) => {
      const slug = await createPage(page, 'Long public page', LONG_WITH_HEADINGS)
      const res = await page.request.put(`/api/pages/${slug}`, { headers: { Origin: test.info().project.use.baseURL }, data: { is_public: true } })
      expect(res.ok()).toBe(true)
      const context = await freshContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      const visitor = await context.newPage()
      await visitor.goto(`/public/page/${slug}`)
      expect(await clearanceAboveTocButton(visitor, '.markdown-viewer > *')).toBeGreaterThanOrEqual(0)
      await context.close()
    })

    test('moving through links with Tab never leaves the focused link under the table of contents button', async ({ page }) => {
      // 每個連結寫得夠長，在手機上佔滿好幾行，右下角一定會碰到按鈕的位置
      const links = Array.from({ length: 30 }, (_, i) => `[${'很長的連結文字'.repeat(8)}${i}](https://example.com/${i})`).join('\n\n')
      const slug = await createPage(page, 'Many links', `## 連結\n\n${links}\n\n## 結尾\n\n結束。\n`)
      await page.goto(`/page/${slug}`)
      await page.locator('.toc-fab').waitFor()
      await page.locator(`${VIEWER} a`).first().focus()
      const coveredLinks = []
      for (let i = 0; i < 29; i++) {
        await page.keyboard.press('Tab')
        const covered = await page.evaluate(() => {
          const fab = document.querySelector('.toc-fab').getBoundingClientRect()
          const link = document.activeElement
          return [...link.getClientRects()].some((r) => r.left < fab.right && fab.left < r.right && r.top < fab.bottom && fab.top < r.bottom)
            ? link.getAttribute('href') : null
        })
        if (covered) coveredLinks.push(covered)
      }
      expect(coveredLinks).toEqual([])
    })

    test('sticky notes sit between paragraphs and nothing scrolls sideways', async ({ page }) => {
      const slug = await createPage(page, 'Phone page', `${RICH}\n${STICKY_NOTES}\n${await photos(page)}`)
      await page.goto(`/page/${slug}`)
      const viewer = page.locator(VIEWER)
      await expect(viewer.locator('.mermaid-block svg')).toContainText('結束')
      await expect(viewer.locator('.sticky-note')).toHaveCount(2)
      const floats = await viewer.locator('.sticky-note').evaluateAll((els) => els.map((e) => getComputedStyle(e).float))
      expect(floats).toEqual(['none', 'none'])
      await imagesLoaded(viewer)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  })
})
