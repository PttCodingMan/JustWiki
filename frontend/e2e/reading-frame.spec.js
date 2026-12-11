import { expect } from '@playwright/test'
import { createPage, useTheme } from './helpers.js'
import { test } from './ui/lib.js'

// 筆記本主題的正文欄與右側目錄一起置中；簡潔主題維持滿版的正文欄

const LONG = Array.from({ length: 12 }, (_, i) => `## 第 ${i + 1} 節\n\n${'這是一段用來把頁面拉長的文字，'.repeat(12)}`).join('\n\n')

async function frame(page, theme, width) {
  await page.setViewportSize({ width, height: 900 })
  const slug = await createPage(page, `Frame ${theme} ${width}`, LONG)
  await page.goto(`/page/${slug}`)
  await page.locator('[data-reading-body] .markdown-viewer').waitFor()
  return page.evaluate(() => {
    const frameEl = document.querySelector('.page-frame--reading')
    const main = frameEl.closest('main')
    const text = document.querySelector('[data-reading-body]').getBoundingClientRect()
    const rail = frameEl.querySelector(':scope > aside').getBoundingClientRect()
    const m = main.getBoundingClientRect()
    // 不算捲軸的寬度
    const inner = m.right - (main.offsetWidth - main.clientWidth)
    return { left: Math.round(text.left - m.left), right: Math.round(inner - rail.right), textWidth: Math.round(text.width) }
  })
}

test.describe('reading frame', () => {
  for (const [theme, width] of [['journal', 1600], ['lamplight', 1600], ['journal', 1280]]) {
    test(`${theme} at ${width}px centres the text column and the rail together`, async ({ page }) => {
      await useTheme(page, theme)
      const m = await frame(page, theme, width)
      expect(Math.abs(m.left - m.right), JSON.stringify(m)).toBeLessThanOrEqual(4)
    })
  }

  test('the plain theme keeps the full-width text column at 1600px', async ({ page }) => {
    await useTheme(page, 'plain')
    const m = await frame(page, 'plain', 1600)
    expect(m.textWidth).toBeGreaterThan(700)
  })

  // 有沒有側注、寬區塊，標題和正文都從同一條左緣開始，換頁時不會左右跳
  for (const [theme, width] of [['journal', 1440], ['lamplight', 1440], ['journal', 1920]]) {
    test(`${theme} at ${width}px starts every page on the same left edge`, async ({ page }) => {
      await useTheme(page, theme)
      await page.setViewportSize({ width, height: 900 })
      const pages = {
        plain: await createPage(page, `Plain ${theme} ${width}`, LONG),
        sidenote: await createPage(page, `Sidenote ${theme} ${width}`, `A sentence with a note.[^1]\n\n${LONG}\n\n[^1]: The note in the margin.`),
        wide: await createPage(page, `Wide ${theme} ${width}`, `${LONG}\n\n\`\`\`text\n${'x'.repeat(160)}\n\`\`\`\n`),
      }
      const edges = {}
      for (const [name, slug] of Object.entries(pages)) {
        await page.goto(`/page/${slug}`)
        await page.locator('[data-reading-body] .markdown-viewer').waitFor()
        edges[name] = await page.locator('h1').first().evaluate((el) => Math.round(el.getBoundingClientRect().left))
        edges[`${name} text`] = await page.locator('.markdown-viewer > :is(p, h2)').first().evaluate((el) => Math.round(el.getBoundingClientRect().left))
      }
      await page.goto(`/page/${pages.plain}/edit`)
      await page.locator('.ProseMirror').waitFor()
      edges['plain editor'] = await page.locator('.ProseMirror > :is(p, h2)').first().evaluate((el) => Math.round(el.getBoundingClientRect().left))
      const values = Object.values(edges)
      expect(Math.max(...values) - Math.min(...values), JSON.stringify(edges)).toBeLessThanOrEqual(1)
    })
  }
})
