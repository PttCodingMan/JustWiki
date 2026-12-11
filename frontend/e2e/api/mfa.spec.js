import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, newUser, totp } from '../api.js'

// 每個測試各用一位新使用者綁 MFA：同一組 TOTP 區間只能用一次，共用帳號會互相吃掉驗證碼

async function enroll(ctx) {
  const { secret } = await (await ctx.post('/api/auth/mfa/setup')).json()
  const res = await ctx.post('/api/auth/mfa/enable', { data: { code: totp(secret) } })
  expect(res.status(), await res.text()).toBe(200)
  return { secret, codes: (await res.json()).recovery_codes }
}

async function userWithMfa() {
  const admin = await asAdmin()
  const user = await newUser(admin)
  const { secret, codes } = await enroll(user.ctx)
  return { admin, user, secret, codes, dispose: () => Promise.all([admin.dispose(), user.ctx.dispose()]) }
}

async function passwordStep(user) {
  const ctx = await anonymous()
  const res = await ctx.post('/api/auth/login', { data: { username: user.username, password: user.password } })
  expect(res.status()).toBe(200)
  return { ctx, body: await res.json() }
}

test.describe('MFA', () => {
  // 測試實例沒設 PUBLIC_BASE_URL，站台主機是預設的 localhost
  test('the authenticator label names the account with the site host and no port', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const { otpauth_uri: uri } = await (await user.ctx.post('/api/auth/mfa/setup')).json()
    const label = decodeURIComponent(new URL(uri).pathname.slice(1))
    expect(label.split(':').at(-1)).toBe(`${user.username}@localhost`)
    await Promise.all([admin.dispose(), user.ctx.dispose()])
  })

  test('enabling MFA returns ten recovery codes and keeps the current session signed in', async () => {
    const s = await userWithMfa()
    expect(s.codes).toHaveLength(10)
    expect((await s.user.ctx.get('/api/auth/me')).status()).toBe(200)
    await s.dispose()
  })

  test('signing in takes the password, then a TOTP code; a wrong code is refused', async () => {
    const s = await userWithMfa()
    const { ctx, body } = await passwordStep(s.user)
    expect(body).toEqual({ mfa_required: true })
    expect((await ctx.get('/api/auth/me')).status()).toBe(401)

    const wrong = totp(s.secret) === '000000' ? '111111' : '000000'
    expect((await ctx.post('/api/auth/login/mfa', { data: { code: wrong } })).status()).toBe(401)
    // 綁定時已經用掉目前這個區間，下一個區間的碼仍在容許的時間誤差內
    const res = await ctx.post('/api/auth/login/mfa', { data: { code: totp(s.secret, Date.now() + 30_000) } })
    expect(res.status(), await res.text()).toBe(200)
    expect((await ctx.get('/api/auth/me')).status()).toBe(200)
    await Promise.all([s.dispose(), ctx.dispose()])
  })

  test('a recovery code signs in once and cannot be used again', async () => {
    const s = await userWithMfa()
    const first = await passwordStep(s.user)
    expect((await first.ctx.post('/api/auth/login/mfa', { data: { code: s.codes[0] } })).status()).toBe(200)
    expect((await (await first.ctx.get('/api/auth/mfa')).json()).recovery_codes_remaining).toBe(9)

    const again = await passwordStep(s.user)
    expect((await again.ctx.post('/api/auth/login/mfa', { data: { code: s.codes[0] } })).status()).toBe(401)
    await Promise.all([s.dispose(), first.ctx.dispose(), again.ctx.dispose()])
  })

  test('MFA can be turned off with a recovery code', async () => {
    const s = await userWithMfa()
    const res = await s.user.ctx.post('/api/auth/mfa/disable', { data: { code: s.codes[1] } })
    expect(res.status(), await res.text()).toBe(200)
    const { ctx, body } = await passwordStep(s.user)
    expect(body).not.toHaveProperty('mfa_required')
    await Promise.all([s.dispose(), ctx.dispose()])
  })

  test('an admin reset clears MFA and ends the user\'s sessions; the user then signs in with the password only', async () => {
    const s = await userWithMfa()
    expect((await s.admin.delete(`/api/users/${s.user.id}/mfa`)).status()).toBe(204)
    expect((await s.user.ctx.get('/api/auth/me')).status()).toBe(401)
    const { ctx, body } = await passwordStep(s.user)
    expect(body).not.toHaveProperty('mfa_required')
    expect((await ctx.get('/api/auth/me')).status()).toBe(200)
    await Promise.all([s.dispose(), ctx.dispose()])
  })
})
