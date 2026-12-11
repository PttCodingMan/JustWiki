import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, newUser, totp } from '../api.js'

// 強制 MFA 時，沒綁定的 session 連改設定都會被擋。所以由一位已綁定 MFA 的臨時管理員開關，
// 不用 global-setup 的 admin（它沒綁 MFA，開了就關不回來）
test.describe('MFA enforcement', () => {
  test('when MFA is required for everyone, an editor must enroll before using the API and cannot turn it off', async () => {
    const admin = await asAdmin()
    const enforcer = await newUser(admin, 'admin')
    const { secret } = await (await enforcer.ctx.post('/api/auth/mfa/setup')).json()
    expect((await enforcer.ctx.post('/api/auth/mfa/enable', { data: { code: totp(secret) } })).status()).toBe(200)
    const editor = await newUser(admin)
    await editor.ctx.dispose()
    const ctx = await anonymous()

    try {
      const enforce = await enforcer.ctx.put('/api/settings', { data: { mfa_enforcement: 'all' } })
      expect(enforce.status(), await enforce.text()).toBe(200)

      // #129：登入回應就要帶旗標，前端才能直接導去綁定頁
      const signIn = await ctx.post('/api/auth/login', { data: { username: editor.username, password: editor.password } })
      expect((await signIn.json()).user?.mfa_enrollment_required).toBe(true)
      expect((await (await ctx.get('/api/auth/me')).json()).mfa_enrollment_required).toBe(true)
      const blocked = await ctx.get('/api/pages')
      expect(blocked.status()).toBe(403)
      expect(await blocked.text()).toContain('MFA')

      const { secret: editorSecret } = await (await ctx.post('/api/auth/mfa/setup')).json()
      expect((await ctx.post('/api/auth/mfa/enable', { data: { code: totp(editorSecret) } })).status()).toBe(200)
      expect((await ctx.get('/api/pages')).status()).toBe(200)
      const disable = await ctx.post('/api/auth/mfa/disable', { data: { code: totp(editorSecret, Date.now() + 30_000) } })
      expect(disable.status()).toBe(403)
    } finally {
      const restore = await enforcer.ctx.put('/api/settings', { data: { mfa_enforcement: 'off' } })
      expect(restore.status(), await restore.text()).toBe(200)
      // 多出來的管理員會影響「最後一位管理員」相關的測試
      expect((await admin.delete(`/api/users/${enforcer.id}`)).status()).toBe(204)
      await Promise.all([admin.dispose(), enforcer.ctx.dispose(), ctx.dispose()])
    }
  })
})
