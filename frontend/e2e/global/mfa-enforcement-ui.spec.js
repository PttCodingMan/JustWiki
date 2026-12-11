import { expect } from '@playwright/test'
import { asAdmin, newUser, totp } from '../api.js'
import { collectProblems, freshContext, submitLogin, test } from '../ui/lib.js'

// 全站強制兩步驟驗證。開著的時候沒綁定的 admin 也動不了設定，
// 所以由一位已經綁定的 admin 來開、來關

const ENROLL_NOTICE = 'Your administrator requires two-step verification'

async function enrolledAdmin(admin) {
  const enforcer = await newUser(admin, 'admin')
  const { secret } = await (await enforcer.ctx.post('/api/auth/mfa/setup')).json()
  const enabled = await enforcer.ctx.post('/api/auth/mfa/enable', { data: { code: totp(secret) } })
  if (!enabled.ok()) throw new Error(`enable MFA failed: ${enabled.status()} ${await enabled.text()}`)
  return enforcer
}

async function setEnforcement(ctx, value) {
  const res = await ctx.put('/api/settings', { data: { mfa_enforcement: value } })
  if (!res.ok()) throw new Error(`set mfa_enforcement=${value} failed: ${res.status()} ${await res.text()}`)
}

test.describe('site-wide two-step verification', () => {
  test('a user without it is sent to the enrollment page and kept there', async ({ browser }) => {
    const admin = await asAdmin()
    const editor = await newUser(admin, 'editor')
    await editor.ctx.dispose()
    const enforcer = await enrolledAdmin(admin)
    await setEnforcement(enforcer.ctx, 'all')
    try {
      const context = await freshContext(browser)
      const page = await context.newPage()
      // 綁定前畫面查其他資料會被擋成 403，那是預期的
      const problems = collectProblems(page, [/\/api\//])
      await submitLogin(page, editor.username, editor.password)
      await expect(page.getByText(ENROLL_NOTICE)).toBeVisible()
      await page.goto('/profile')
      await expect(page.getByText(ENROLL_NOTICE)).toBeVisible()
      expect(problems).toEqual([])
      await context.close()
    } finally {
      await setEnforcement(enforcer.ctx, 'off')
      await enforcer.ctx.dispose()
      await admin.dispose()
    }
  })
})
