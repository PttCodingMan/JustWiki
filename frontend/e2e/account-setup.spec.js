import { expect } from '@playwright/test'
import { asAdmin, uniqueName } from './api.js'
import { collectProblems, freshContext, signIn, test } from './ui/lib.js'

test.describe('password setup link', () => {
  test('an invited user sets a password on the setup page and signs in with it', async ({ browser }) => {
    const admin = await asAdmin()
    const name = uniqueName('invitee')
    const res = await admin.post('/api/users/invite', { data: { email: `${name}@example.com` } })
    expect(res.status()).toBe(201)
    const invite = await res.json()
    await admin.dispose()
    const password = `pw-${name}-12345`

    const context = await freshContext(browser)
    const page = await context.newPage()
    const problems = collectProblems(page)
    await page.goto(invite.setup_path)
    await expect(page.getByText('Set your password')).toBeVisible()
    await page.getByLabel('New password', { exact: true }).fill(password)
    await page.getByLabel('Repeat password').fill(password)
    await page.getByRole('button', { name: 'Set password' }).click()
    await expect(page.getByText(`Your password is set. Sign in as ${invite.username}.`)).toBeVisible()
    expect(page.url()).not.toContain('token=')

    await signIn(page, invite.username, password)
    expect(problems).toEqual([])
    await context.close()
  })
})
