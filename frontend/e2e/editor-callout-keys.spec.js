import { expect } from '@playwright/test'
// 原本的手動腳本也檢查頁面沒有錯誤：用會檢查主控台錯誤與失敗請求的 test
import { test } from './ui/lib.js'
import { createPage, markdownOf, openEditor, useTheme } from './helpers.js'

// callout 的 `:::type` 與 `:::` 標記平常藏起來；Home / End 不能把游標帶到標記外面，
// 否則接著打的字會落在標記另一側，callout 就壞了

async function save(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).not.toHaveURL(/\/edit$/)
}

// 點在那段文字的中間：點段落中心可能落在 callout 標籤那一行
async function clickText(page, text) {
  const box = await page.locator('.ProseMirror').evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.textContent.indexOf(text)
      if (at === -1) continue
      const range = document.createRange()
      range.setStart(n, at)
      range.setEnd(n, at + text.length)
      const r = range.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    return null
  }, text)
  await page.mouse.click(box.x, box.y)
}

async function typeAt(page, slug, text, key, typed) {
  await openEditor(page, slug)
  await clickText(page, text)
  await page.keyboard.press(key)
  await page.keyboard.type(typed)
  await save(page)
  return markdownOf(page, slug)
}

// 預設的筆記本主題每次都跑；簡潔主題的排版不同，發版前完整跑一次
for (const [theme, title, tag] of [['journal', 'Home and End inside a callout', []], ['plain', 'Home and End inside a callout (plain theme)', ['@full']]]) {
  test.describe(title, { tag }, () => {
    test.beforeEach(async ({ page }) => { await useTheme(page, theme) })

    test('End on the last line stays before the closing marker', async ({ page }) => {
      const slug = await createPage(page, 'End one paragraph', 'Before\n\n:::tip\nTip text\n:::\n\nAfter\n')
      const md = await typeAt(page, slug, 'Tip text', 'End', 'X')
      expect(md).toMatch(/:::tip\s+Tip textX\s+:::/)
    })

    test('Home on the first line stays after the opening marker', async ({ page }) => {
      const slug = await createPage(page, 'Home one paragraph', 'Before\n\n:::tip\nTip text\n:::\n\nAfter\n')
      const md = await typeAt(page, slug, 'Tip text', 'Home', 'Y')
      expect(md).toMatch(/:::tip\s+YTip text\s+:::/)
    })

    test('End on the last line of a callout of several paragraphs', async ({ page }) => {
      const slug = await createPage(page, 'End several paragraphs', ':::info\n\nFirst paragraph\n\nLast line\n:::\n\nAfter\n')
      const md = await typeAt(page, slug, 'Last line', 'End', 'Z')
      expect(md).toMatch(/Last lineZ\s+:::/)
    })

    test('End in an opened sticky note', async ({ page }) => {
      const slug = await createPage(page, 'End sticky', 'Before\n\n:::sticky\nNote text\n:::\n\nAfter\n')
      await openEditor(page, slug)
      await page.locator('.ProseMirror .sticky-note').click()
      await page.keyboard.press('End')
      await page.keyboard.type('W')
      await save(page)
      expect(await markdownOf(page, slug)).toMatch(/:::sticky\s+Note textW\s+:::/)
    })

    test('Shift+End selects to the end of the text, not the marker', async ({ page }) => {
      const slug = await createPage(page, 'Shift End', 'Before\n\n:::tip\nTip text\n:::\n\nAfter\n')
      await openEditor(page, slug)
      await clickText(page, 'Tip text')
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+End')
      expect(await page.evaluate(() => getSelection().toString())).toBe('Tip text')
    })

    test('the closing marker can still be reached with the arrow keys', async ({ page }) => {
      const slug = await createPage(page, 'Arrow to marker', 'Before\n\n:::tip\nTip text\n:::\n\nAfter\n')
      await openEditor(page, slug)
      await clickText(page, 'Tip text')
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowRight')
      await expect(page.locator('.ProseMirror .callout-marker-close')).toBeVisible()
    })

    test('Home on a later paragraph goes to the start of that line', async ({ page }) => {
      const slug = await createPage(page, 'Home later paragraph', ':::warning\n\nFirst paragraph\n\nLast line\n:::\n')
      const md = await typeAt(page, slug, 'Last line', 'Home', 'Q')
      expect(md).toMatch(/First paragraph\s+QLast line\s+:::/)
    })

    test('End outside a callout still goes to the end of the line', async ({ page }) => {
      const slug = await createPage(page, 'End outside', 'Plain line\n\n:::tip\nTip text\n:::\n')
      const md = await typeAt(page, slug, 'Plain line', 'End', 'P')
      expect(md).toMatch(/^Plain lineP/m)
      expect(md).toMatch(/:::tip\s+Tip text\s+:::/)
    })
  })
}
