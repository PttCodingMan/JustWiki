import { expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from './api.js'
import { createPage } from './helpers.js'
import { browserAs, test } from './ui/lib.js'

test.describe('page discussion', () => {
  test('a comment posted from the page shows up for another reader without a reload', async ({ page, browser }) => {
    const slug = await createPage(page, 'Discussion', 'A page to talk about.')
    const admin = await asAdmin()
    const reader = await newUser(admin, 'editor')
    await admin.dispose()
    const other = await browserAs(browser, reader)
    await other.page.goto(`/page/${slug}`)
    await expect(other.page.getByPlaceholder('Write a comment...')).toBeVisible()

    await page.goto(`/page/${slug}`)
    const text = uniqueName('live comment')
    await page.getByPlaceholder('Write a comment...').fill(text)
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    await expect(page.getByText(text)).toBeVisible()
    await expect(other.page.getByText(text)).toBeVisible({ timeout: 15_000 })
    expect(other.problems).toEqual([])
    await other.context.close()
    await reader.ctx.dispose()
  })
})
