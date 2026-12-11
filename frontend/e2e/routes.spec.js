import { expect } from '@playwright/test'
import { createPage } from './helpers.js'
import { test, trackApiRequests } from './ui/lib.js'

// 每個主要畫面都打得開，主控台與 API 沒有錯誤（錯誤由 ui/lib.js 的 problems 在測試結束時檢查）

const ROUTES = ['/', `/search?q=${encodeURIComponent('蘋果')}`, '/activity', '/graph', '/admin', '/dashboard', '/profile', '/trash', '/reviews', '/new']

test.describe('main routes', () => {
  for (const route of ROUTES) {
    test(`${route} loads without errors`, async ({ page }) => {
      const settled = trackApiRequests(page)
      const res = await page.goto(route)
      expect(res.ok()).toBe(true)
      await expect(page.locator('main')).toBeVisible()
      await settled()
    })
  }

  test('the version history of a page loads without errors', async ({ page }) => {
    const slug = await createPage(page, 'Versions route', 'First version.')
    const settled = trackApiRequests(page)
    const res = await page.goto(`/page/${slug}/versions`)
    expect(res.ok()).toBe(true)
    await expect(page.locator('main')).toBeVisible()
    await settled()
  })
})

test.describe('admin page', () => {
  test('has the backup sections and the media library, and no Draw.io section', async ({ page }) => {
    await page.goto('/admin')
    await expect(page.locator('#git-backup-title')).toBeVisible()
    await expect(page.locator('#auto-backup-title')).toBeVisible()
    await expect(page.locator('#admin-library label', { hasText: 'Show unused only' })).toBeVisible()
    // 媒體庫列表會顯示檔名與頁面標題，只看區塊標題與右側目錄
    const headings = await page.locator('main h1, main h2, main h3, main [role="tab"], main nav a, main aside a').allTextContents()
    expect(headings.length).toBeGreaterThan(3)
    expect(headings.filter((h) => /draw\.io|diagram/i.test(h))).toEqual([])
  })
})
