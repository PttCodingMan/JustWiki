import { test, expect, request } from '@playwright/test'
import { STORAGE_STATE } from '../../playwright.config.js'
import { adminCredentials, anonymous, asAdmin, login, newUser } from '../api.js'

test.describe('sign-in and session', () => {
  test('signs in with the right password and refuses a wrong one', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const me = await user.ctx.get('/api/auth/me')
    expect(me.status()).toBe(200)
    expect((await me.json()).username).toBe(user.username)

    const other = await anonymous()
    const res = await other.post('/api/auth/login', { data: { username: user.username, password: `nope-${user.password}` } })
    expect(res.status()).toBe(401)
    expect((await other.get('/api/auth/me')).status()).toBe(401)
    await Promise.all([admin.dispose(), user.ctx.dispose(), other.dispose()])
  })

  test('/me reports the signed-in admin', async () => {
    const admin = await asAdmin()
    const me = await (await admin.get('/api/auth/me')).json()
    expect(me).toMatchObject({ username: adminCredentials.username, role: 'admin' })
    await admin.dispose()
  })

  test('a cookie-authenticated write from a foreign origin is rejected', async ({ baseURL }) => {
    const evil = await request.newContext({ baseURL, storageState: STORAGE_STATE, extraHTTPHeaders: { Origin: 'https://evil.example' } })
    const res = await evil.post('/api/pages', { data: { title: 'csrf' } })
    expect(res.status()).toBe(403)
    await evil.dispose()
  })

  test('logout ends the session', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const res = await user.ctx.post('/api/auth/logout')
    expect([200, 204]).toContain(res.status())
    expect((await user.ctx.get('/api/auth/me')).status()).toBe(401)
    await Promise.all([admin.dispose(), user.ctx.dispose()])
  })

  // #131：登出要撤銷 JWT 本身，不能只清掉瀏覽器的 cookie
  test('a cookie copied before logout is rejected afterwards, while another device stays signed in', async ({ baseURL }) => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const otherDevice = await login(user.username, user.password)
    const stolenState = await user.ctx.storageState()
    expect((await user.ctx.get('/api/auth/me')).status()).toBe(200)

    const res = await user.ctx.post('/api/auth/logout')
    expect([200, 204]).toContain(res.status())

    const copy = await request.newContext({ baseURL, storageState: stolenState, extraHTTPHeaders: { Origin: baseURL } })
    expect((await copy.get('/api/auth/me')).status()).toBe(401)
    expect((await otherDevice.get('/api/auth/me')).status()).toBe(200)
    await Promise.all([admin.dispose(), user.ctx.dispose(), otherDevice.dispose(), copy.dispose()])
  })

  test('re-sending the current digest frequency succeeds', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const current = (await (await user.ctx.get('/api/auth/profile')).json()).digest_frequency
    const res = await user.ctx.put('/api/auth/profile', { data: { digest_frequency: current } })
    expect(res.status(), await res.text()).toBe(200)
    await Promise.all([admin.dispose(), user.ctx.dispose()])
  })
})
