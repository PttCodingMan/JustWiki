import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, newToken, newUser, uniqueName } from '../api.js'
import { createPage } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('page views and token use', () => {
  test('a view counts once per viewer within the window', async () => {
    const page = await createPage(admin, uniqueName('views'))
    const views = async (ctx) => (await (await ctx.get(`/api/pages/${page.slug}`)).json()).view_count
    const first = await views(admin)
    expect(first).toBeGreaterThanOrEqual(1)
    expect(await views(admin)).toBe(first)
    expect(await views(admin)).toBe(first)
    const editor = await newUser(admin, 'editor')
    expect(await views(editor.ctx)).toBe(first + 1)
    await editor.ctx.dispose()
  })

  test("a token's last use is recorded once and not rewritten within a minute", async () => {
    const token = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const lastUsed = async () => (await (await admin.get('/api/auth/tokens')).json()).find((t) => t.id === token.id).last_used
    expect(await lastUsed()).toBeNull()

    const bearer = await anonymous({ Authorization: `Bearer ${token.token}` })
    expect((await bearer.get('/api/auth/me')).status()).toBe(200)
    const first = await lastUsed()
    expect(first).not.toBeNull()
    // last_used 存到秒；隔一秒以上再用，有改寫的話一定看得出來
    await new Promise((r) => setTimeout(r, 1100))
    await bearer.get('/api/auth/me')
    expect(await lastUsed()).toBe(first)
    await bearer.dispose()
  })
})
