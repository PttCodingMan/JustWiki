import { expect } from '@playwright/test'
import { STORAGE_STATE } from '../../playwright.config.js'
import { asAdmin } from '../api.js'
import { test } from '../ui/lib.js'

// Changes the language every other test's browser would start in, so it runs alone here.
test.describe('site default language', () => {
  test('an English browser opens in the site language until its owner picks another', async ({ page, browser }) => {
    const admin = await asAdmin()
    try {
      expect((await admin.put('/api/settings', { data: { default_language: 'zh-TW' } })).status()).toBe(200)

      await page.goto('/')
      await expect(page.getByRole('link', { name: '最近變更' })).toBeVisible()
      expect(await page.evaluate(() => localStorage.getItem('lang'))).toBeNull()

      await page.getByRole('button', { name: '切換語言' }).click()
      await page.getByRole('button', { name: 'English' }).click()
      await expect(page.getByRole('link', { name: 'Recent Changes' })).toBeVisible()
      await page.reload()
      await expect(page.getByRole('link', { name: 'Recent Changes' })).toBeVisible()
      await expect(page.getByRole('link', { name: '最近變更' })).toHaveCount(0)

      // Someone else's browser, also set to English, still gets the site language.
      const other = await browser.newContext({ storageState: STORAGE_STATE, locale: 'en-US' })
      const otherPage = await other.newPage()
      await otherPage.goto('/')
      await expect(otherPage.getByRole('link', { name: '最近變更' })).toBeVisible()

      // Cleared again, that browser goes back to its own language.
      expect((await admin.put('/api/settings', { data: { default_language: '' } })).status()).toBe(200)
      await otherPage.reload()
      await expect(otherPage.getByRole('link', { name: 'Recent Changes' })).toBeVisible()
      await other.close()
    } finally {
      await admin.put('/api/settings', { data: { default_language: '' } })
      await admin.dispose()
    }
  })

  test('the sign-in page follows the site language too', async ({ browser }) => {
    const admin = await asAdmin()
    const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] }, locale: 'en-US' })
    try {
      await admin.put('/api/settings', { data: { default_language: 'ja' } })
      const page = await visitor.newPage()
      await page.goto('/login')
      await expect(page.getByRole('button', { name: 'ログイン' })).toBeVisible()
    } finally {
      await admin.put('/api/settings', { data: { default_language: '' } })
      await Promise.all([admin.dispose(), visitor.close()])
    }
  })
})
