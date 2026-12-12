import { expect } from '@playwright/test'
import { test } from './ui/lib.js'

// 全新的 wiki 只有每個介面語言一封歡迎信：普通的根頁面，可以編輯；只有訪客語言那一封在側邊欄預設展開

async function welcomeSlugs(page) {
  return (await (await page.request.get('/api/settings')).json()).welcome_page_slugs
}

test.describe('the welcome letter', () => {
  test('is an ordinary page that can be edited', async ({ page }) => {
    const { en } = await welcomeSlugs(page)
    await page.goto(`/page/${en}`)
    await expect(page.locator('.fab-btn-primary:visible', { hasText: 'Edit' })).toBeVisible()
    await page.goto(`/page/${en}/edit`)
    await expect(page.locator('.ProseMirror')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(`/page/${en}/edit`)
  })

  test.describe('for a Traditional Chinese visitor', () => {
    test.use({ locale: 'zh-TW' })

    test("only the letter in the visitor's language starts expanded in the sidebar", async ({ page }) => {
      const homes = await welcomeSlugs(page)
      // 側邊欄只有有子頁的列才有展開鈕，所以先在兩封歡迎信底下各放一頁
      const tree = await (await page.request.get('/api/pages/tree')).json()
      for (const slug of [homes['zh-TW'], homes.en]) {
        const parent = tree.find((n) => n.slug === slug)
        const res = await page.request.post('/api/pages', {
          headers: { Origin: test.info().project.use.baseURL },
          data: { title: 'Letter child', content_md: 'child', parent_id: parent.id },
        })
        expect(res.status(), await res.text()).toBe(201)
      }
      await page.goto('/')
      const toggle = (slug) => page.locator(`a[href="/page/${slug}"]`).first().locator('xpath=..').locator('button[aria-expanded]').first()
      await expect(toggle(homes['zh-TW'])).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle(homes.en)).toHaveAttribute('aria-expanded', 'false')
    })
  })
})
