import { expect } from '@playwright/test'
import { uniqueName } from './api.js'
import { createPage } from './helpers.js'
import { test } from './ui/lib.js'

test.describe('quick search', () => {
  test('Ctrl+K opens search and typing a word finds the page', async ({ page }) => {
    const word = uniqueName('needle').replace('-', '')
    const title = uniqueName('Search target')
    await createPage(page, title, `這頁有關鍵字 ${word}alpha 與中文詞彙。`)
    await page.goto('/')
    await page.locator('main').waitFor()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Search' })
    await expect(dialog.getByRole('textbox')).toBeFocused()
    await page.keyboard.type(`${word}alpha`)
    await expect(dialog.getByText(title)).toBeVisible()
  })
})
