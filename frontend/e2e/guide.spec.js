import { expect } from '@playwright/test'
import { test } from './ui/lib.js'

// 內建導覽頁唯讀：沒有編輯入口，只能複製成新頁面。導覽頁在測試實例第一次啟動時由 backend/app/seed/guide/ 建立

const VIEWER = '[data-reading-body] .markdown-viewer'

async function guideHomes(page) {
  return (await (await page.request.get('/api/settings')).json()).guide_home_slugs
}

async function guidePage(page, title) {
  const tree = await (await page.request.get('/api/pages/tree')).json()
  const flat = (nodes) => nodes.flatMap((n) => [n, ...flat(n.children || [])])
  const found = flat(tree).find((n) => n.is_guide && n.title === title)
  if (!found) throw new Error(`guide page "${title}" not found`)
  return found
}

async function openPageMenu(page) {
  await page.locator('button[aria-label="More actions"]:visible').first().click()
  const menu = page.locator('.page-actions-menu:visible')
  await expect(menu).toBeVisible()
  return menu
}

test.describe('built-in guide pages', () => {
  test('a guide page offers no way to edit it, only to copy it', async ({ page }) => {
    const guide = await guidePage(page, 'Keyboard Shortcuts')
    await page.goto(`/page/${guide.slug}`)
    await expect(page.locator(VIEWER)).toBeVisible()
    await expect(page.locator('.fab-btn-primary:visible', { hasText: 'Edit' })).toHaveCount(0)
    // 複製只放在頁面選單裡，頁面上沒有唯讀橫幅
    await expect(page.locator('button:visible', { hasText: 'Copy to a new page' })).toHaveCount(0)
    const menu = await openPageMenu(page)
    const items = (await menu.locator('button').allTextContents()).map((s) => s.trim())
    expect(items).toContain('Copy to a new page')
    expect(items).not.toContain('Edit')
    await page.keyboard.press('Escape')

    const sidebarActions = page.locator(`button[aria-label="Page actions for ${guide.title}"]`).first()
    await sidebarActions.scrollIntoViewIfNeeded()
    await sidebarActions.click({ force: true })
    const sidebarMenu = page.locator('[role="menu"]').last()
    await expect(sidebarMenu).toBeVisible()
    await expect(sidebarMenu.getByText('Edit', { exact: true })).toHaveCount(0)
  })

  test('Ctrl+E on a guide page stays on the page', async ({ page }) => {
    const guide = await guidePage(page, 'Keyboard Shortcuts')
    await page.goto(`/page/${guide.slug}`)
    await page.locator(VIEWER).click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+e')
    // 要確認「什麼都沒發生」只能等一段時間；一般頁面這段時間內早就換到編輯器了
    await page.waitForTimeout(1000)
    expect(new URL(page.url()).pathname).toBe(`/page/${guide.slug}`)
    await expect(page.locator('.ProseMirror')).toHaveCount(0)
  })

  test('opening the edit address of a guide page sends you back to the page', async ({ page }) => {
    const guide = await guidePage(page, 'Keyboard Shortcuts')
    await page.goto(`/page/${guide.slug}/edit`)
    await expect(page).toHaveURL(new RegExp(`/page/${guide.slug}$`))
  })

  test('copying a guide page opens an editable page with the same text', async ({ page }) => {
    const guide = await guidePage(page, 'Keyboard Shortcuts')
    const original = await (await page.request.get(`/api/pages/${guide.slug}`)).json()
    await page.goto(`/page/${guide.slug}`)
    const menu = await openPageMenu(page)
    await menu.locator('button', { hasText: 'Copy to a new page' }).click()
    await expect(page).toHaveURL(/\/edit$/)
    const slug = new URL(page.url()).pathname.split('/')[2]
    expect(slug).not.toBe(guide.slug)
    await expect(page.locator('.ProseMirror')).toBeVisible()
    const copy = await (await page.request.get(`/api/pages/${slug}`)).json()
    expect(copy.content_md).toBe(original.content_md)
    expect(copy.is_guide).toBe(false)
  })

  test.describe('for a Traditional Chinese visitor', () => {
    test.use({ locale: 'zh-TW' })

    test('only the guide in the visitor\'s language starts expanded in the sidebar', async ({ page }) => {
      const homes = await guideHomes(page)
      await page.goto('/')
      const toggle = (slug) => page.locator(`a[href="/page/${slug}"]`).first().locator('xpath=..').locator('button[aria-expanded]').first()
      await expect(toggle(homes['zh-TW'])).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle(homes.en)).toHaveAttribute('aria-expanded', 'false')
    })
  })
})
