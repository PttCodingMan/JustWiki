import { expect } from '@playwright/test'
import { asAdmin, newUser, totp } from './api.js'
import { collectProblems, freshContext, signIn, submitLogin, test } from './ui/lib.js'

// 兩步驟驗證的畫面：個人資料頁綁定、登入第二步。每個測試用自己新建的一般使用者，不動 admin

const RECOVERY_CODE = /[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/g
const codeField = (page) => page.locator('input[autocomplete="one-time-code"]')
// 伺服器也收前後一個時段的碼，要避開這三個
const wrongCode = (secret) => ['000000', '111111'].find((c) => ![-30_000, 0, 30_000].some((d) => totp(secret, Date.now() + d) === c))

let admin
test.beforeAll(async () => { admin = await asAdmin() })
test.afterAll(async () => { await admin.dispose() })

test.describe('two-step verification', () => {
  test('a user turns it on from the profile page and gets ten recovery codes', async ({ browser }) => {
    const user = await newUser(admin, 'editor')
    await user.ctx.dispose()
    const context = await freshContext(browser)
    const page = await context.newPage()
    const problems = collectProblems(page)
    await signIn(page, user.username, user.password)
    await page.goto('/profile')

    const setupResponse = page.waitForResponse((r) => r.url().endsWith('/api/auth/mfa/setup'))
    await page.getByRole('button', { name: 'Set up two-step verification' }).click()
    const setup = await (await setupResponse).json()
    const qr = page.getByAltText('QR code for adding this wiki to your authenticator app')
    await expect(qr).toBeVisible()
    expect(await qr.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
    expect((await page.locator('body').textContent()).replace(/\s/g, '')).toContain(setup.secret)
    // 測試實例沒設 PUBLIC_BASE_URL，帳號帶的是預設網域 localhost
    expect(decodeURIComponent(setup.otpauth_uri)).toContain(`:${user.username}@localhost?`)

    // 第六碼輸入完就自動送出，不用按按鈕
    const enableResponse = page.waitForResponse((r) => r.url().endsWith('/api/auth/mfa/enable') && r.request().method() === 'POST')
    await codeField(page).pressSequentially(totp(setup.secret), { delay: 30 })
    expect((await enableResponse).ok()).toBe(true)
    await expect(page.getByText(RECOVERY_CODE).first()).toBeVisible()
    const shown = (await page.locator('body').textContent()).match(RECOVERY_CODE)
    expect(new Set(shown).size).toBe(10)
    expect(problems).toEqual([])
    await context.close()
  })

  test('signing in asks for a code, rejects a wrong one and accepts a recovery code', async ({ browser }) => {
    const user = await newUser(admin, 'editor')
    const { secret } = await (await user.ctx.post('/api/auth/mfa/setup')).json()
    const { recovery_codes: recoveryCodes } = await (await user.ctx.post('/api/auth/mfa/enable', { data: { code: totp(secret) } })).json()
    await user.ctx.dispose()

    const context = await freshContext(browser)
    const page = await context.newPage()
    const problems = collectProblems(page, [/\/api\/auth\/login\/mfa$/])
    await submitLogin(page, user.username, user.password)
    await expect(page.getByText('Two-step check')).toBeVisible()

    let verifyRequests = 0
    page.on('request', (r) => { if (r.url().includes('/api/auth/login/mfa')) verifyRequests += 1 })
    await codeField(page).pressSequentially(wrongCode(secret), { delay: 30 })
    await expect(page.getByText(/That code didn't work/)).toBeVisible()
    expect(verifyRequests).toBe(1)
    await expect(codeField(page)).toBeFocused()

    await page.getByRole('button', { name: 'Use a recovery code' }).click()
    await codeField(page).fill(recoveryCodes[0])
    await page.locator('button[type="submit"]').click()
    await expect(page).not.toHaveURL(/\/login/)
    expect(problems).toEqual([])
    await context.close()
  })
})
