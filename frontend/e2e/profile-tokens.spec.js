import { expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from './api.js'
import { createPage } from './helpers.js'
import { browserAs, test } from './ui/lib.js'

// 個人 API 金鑰可以限定在一頁（和它的子頁）；用新的使用者，不動 admin 的金鑰

test.describe('API tokens on the profile page', () => {
  test('a token limited to a page is created from the form and listed with a link to that page', async ({ page, browser }) => {
    const slug = await createPage(page, uniqueName('Token root'), 'Root page.')
    const admin = await asAdmin()
    const user = await newUser(admin, 'editor')
    await admin.dispose()
    const { context, page: profile, problems } = await browserAs(browser, user)
    await profile.goto('/profile')

    const root = profile.locator('#token-root')
    await expect(root).toBeVisible()
    await expect(root).toHaveValue('')
    await expect(profile.locator('#token-root-hint')).toContainText('Other pages are read-only')

    const name = uniqueName('limited')
    await profile.locator('form:has(#token-root) input[maxlength="100"]').fill(name)
    await root.selectOption(slug)
    const created = profile.waitForResponse((r) => r.url().endsWith('/api/auth/tokens') && r.request().method() === 'POST')
    await profile.getByRole('button', { name: 'New Token' }).click()
    const res = await created
    expect(res.status()).toBe(201)
    expect((await res.json()).root_slug).toBe(slug)

    const row = profile.locator('tr', { hasText: name })
    await expect(row.locator(`a[href="/page/${slug}"]`)).toBeVisible()
    await expect(row).toContainText('Active')
    expect(problems).toEqual([])
    await context.close()
    await user.ctx.dispose()
  })
})
