import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, login, newUser, totp, uniqueName } from '../api.js'
import { createPage } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('templates and webhooks', () => {
  test('an admin updates a template and an editor cannot', async () => {
    const editor = await newUser(admin, 'editor')
    const tpl = await (await admin.post('/api/templates', { data: { name: uniqueName('tpl'), content_md: '# a' } })).json()
    const res = await admin.put(`/api/templates/${tpl.id}`, { data: { content_md: '# b', description: 'changed' } })
    expect(res.status()).toBe(200)
    expect((await res.json()).content_md).toBe('# b')
    expect((await editor.ctx.put(`/api/templates/${tpl.id}`, { data: { content_md: 'x' } })).status()).toBe(403)
    await editor.ctx.dispose()
  })

  test('webhooks can be created, listed, updated and deleted, not pointed at private addresses', async () => {
    const editor = await newUser(admin, 'editor')
    const name = uniqueName('wh')
    // 建立時就停用：測試期間其他測試改頁面不會真的送出 webhook
    const created = await admin.post('/api/webhooks', { data: { name, url: 'https://example.com/e2e-hook', events: 'page.updated', is_active: false } })
    expect(created.status(), await created.text()).toBe(201)
    const wh = await created.json()
    expect(await (await admin.get('/api/webhooks')).text()).toContain(name)

    const updated = await admin.put(`/api/webhooks/${wh.id}`, { data: { is_active: false, name: `${name}-2` } })
    expect(updated.status()).toBe(200)
    expect((await updated.json()).name).toBe(`${name}-2`)
    const privateUrl = await admin.put(`/api/webhooks/${wh.id}`, { data: { url: 'http://169.254.169.254/latest' } })
    expect([400, 422]).toContain(privateUrl.status())
    expect((await editor.ctx.get('/api/webhooks')).status()).toBe(403)

    expect((await admin.delete(`/api/webhooks/${wh.id}`)).status()).toBe(204)
    expect(await (await admin.get('/api/webhooks')).text()).not.toContain(name)
    await editor.ctx.dispose()
  })
})

test.describe('groups', () => {
  test('members can be added and removed and a deleted group is gone', async () => {
    const editor = await newUser(admin, 'editor')
    const name = uniqueName('grp')
    const g = await (await admin.post('/api/groups', { data: { name } })).json()
    await admin.post(`/api/groups/${g.id}/members`, { data: { user_id: editor.id } })
    expect(await (await admin.get('/api/groups')).text()).toContain(name)
    const members = await admin.get(`/api/groups/${g.id}/members`)
    expect(members.status()).toBe(200)
    expect(await members.text()).toContain(editor.username)

    expect((await admin.delete(`/api/groups/${g.id}/members/${editor.id}`)).status()).toBe(204)
    expect(await (await admin.get(`/api/groups/${g.id}/members`)).text()).not.toContain(editor.username)
    expect((await admin.delete(`/api/groups/${g.id}`)).status()).toBe(204)
    expect((await admin.get(`/api/groups/${g.id}/members`)).status()).toBe(404)
    await editor.ctx.dispose()
  })
})

// 使用者清單一頁最多 200 筆，平行的測試一直在加使用者，要翻完每一頁
async function allUsernames() {
  const names = []
  for (let page = 1; ; page += 1) {
    const { users } = await (await admin.get('/api/users', { params: { page, per_page: 200 } })).json()
    if (!users.length) return names
    names.push(...users.map((u) => u.username))
  }
}

test.describe('users', () => {
  test('users can be searched and their profiles read', async () => {
    const editor = await newUser(admin, 'editor')
    const search = await admin.get('/api/users/search', { params: { q: editor.username } })
    expect(search.status()).toBe(200)
    expect(await search.text()).toContain(editor.username)
    const profile = await editor.ctx.get(`/api/users/${editor.username}/profile`)
    expect(profile.status()).toBe(200)
    expect(await profile.text()).toContain(editor.username)
    expect((await editor.ctx.get(`/api/users/${uniqueName('nobody')}/profile`)).status()).toBe(404)
    await editor.ctx.dispose()
  })

  test('admins update users, editors cannot, and an admin cannot deactivate themself', async () => {
    const editor = await newUser(admin, 'editor')
    const me = await (await admin.get('/api/auth/me')).json()
    expect((await admin.put(`/api/users/${editor.id}`, { data: { email: `${editor.username}@example.com` } })).status()).toBe(200)
    expect((await editor.ctx.put(`/api/users/${me.id}`, { data: { role: 'viewer' } })).status()).toBe(403)
    expect((await admin.put(`/api/users/${me.id}`, { data: { is_active: false } })).status()).toBe(400)
    await editor.ctx.dispose()
  })

  test('a changed password replaces the old one', async () => {
    const editor = await newUser(admin, 'editor')
    const newPassword = `${editor.password}-new`
    const wrong = await editor.ctx.put('/api/auth/password', { data: { old_password: `wrong-${editor.password}`, new_password: newPassword } })
    expect([400, 401, 403]).toContain(wrong.status())
    expect((await editor.ctx.put('/api/auth/password', { data: { old_password: editor.password, new_password: newPassword } })).status()).toBe(200)

    const anon = await anonymous()
    expect((await anon.post('/api/auth/login', { data: { username: editor.username, password: editor.password } })).status()).toBe(401)
    await anon.dispose()
    const again = await login(editor.username, newPassword)
    expect((await again.get('/api/auth/me')).status()).toBe(200)
    await again.dispose()
    await editor.ctx.dispose()
  })

  test('recovery codes are regenerated only with a valid code and replace the old ones', async () => {
    const editor = await newUser(admin, 'editor')
    const { secret } = await (await editor.ctx.post('/api/auth/mfa/setup')).json()
    const enabled = await editor.ctx.post('/api/auth/mfa/enable', { data: { code: totp(secret) } })
    expect(enabled.status(), await enabled.text()).toBe(200)
    const oldCodes = (await enabled.json()).recovery_codes

    const bad = await editor.ctx.post('/api/auth/mfa/recovery-codes', { data: { code: '000000' } })
    expect([400, 401, 403]).toContain(bad.status())
    // 啟用時用過的那組碼不能再用一次，拿下一個時間窗的碼
    const res = await editor.ctx.post('/api/auth/mfa/recovery-codes', { data: { code: totp(secret, Date.now() + 30_000) } })
    expect(res.status(), await res.text()).toBe(200)
    const newCodes = (await res.json()).recovery_codes
    expect(newCodes).toHaveLength(10)
    expect(newCodes.filter((c) => oldCodes.includes(c))).toEqual([])
    await editor.ctx.dispose()
  })

  test('a deleted user is listed as deleted and can be restored', async () => {
    const editor = await newUser(admin, 'editor')
    expect((await editor.ctx.get('/api/users/deleted')).status()).toBe(403)
    expect((await admin.delete(`/api/users/${editor.id}`)).status()).toBe(204)
    const deleted = await admin.get('/api/users/deleted')
    expect(deleted.status()).toBe(200)
    expect(await deleted.text()).toContain(editor.username)
    expect((await admin.post(`/api/users/${editor.id}/restore`, { data: {} })).status()).toBe(200)
    expect(await allUsernames()).toContain(editor.username)
    await editor.ctx.dispose()
  })
})

test.describe('sign-in providers, digest and email', () => {
  test('login providers are listed and unknown OAuth providers are 404', async () => {
    const anon = await anonymous()
    expect((await anon.get('/api/auth/providers')).status()).toBe(200)
    expect((await anon.get('/api/auth/oauth/nosuch/login', { maxRedirects: 0 })).status()).toBe(404)
    expect((await anon.get('/api/auth/oauth/nosuch/callback', { maxRedirects: 0 })).status()).toBe(404)
    await anon.dispose()
  })

  test('digest unsubscribe rejects a bad token', async () => {
    const anon = await anonymous()
    expect([400, 404]).toContain((await anon.post('/api/digest/unsubscribe', { params: { token: 'not-a-token' } })).status())
    await anon.dispose()
  })

  test('a test email without SMTP configured explains why it failed', async () => {
    const res = await admin.post('/api/settings/test-email')
    expect([400, 409, 503]).toContain(res.status())
    expect(await res.text()).not.toBe('')
  })
})

test.describe('sync targets', () => {
  test('a sync target refuses a non-HTTP remote', async () => {
    const res = await admin.post('/api/sync-targets', { data: { name: uniqueName('sync'), remote: 'ext::sh -c id', scope_kind: 'public' } })
    expect([400, 422]).toContain(res.status())
  })

  test('a sync target keeps its token secret and reports a failing remote', async () => {
    const editor = await newUser(admin, 'editor')
    const page = await createPage(admin, uniqueName('sync-root'), 'x')
    const name = uniqueName('sync')
    const token = uniqueName('secret')
    const created = await admin.post('/api/sync-targets', {
      data: { name, remote: 'https://e2e-nowhere.invalid/s.git', scope_kind: 'subtree', scope_slug: page.slug, token },
    })
    expect(created.status(), await created.text()).toBe(201)
    expect(await created.text()).not.toContain(token)
    const st = await created.json()

    const list = await (await admin.get('/api/sync-targets')).text()
    expect(list).toContain(name)
    expect(list).not.toContain(token)
    const updated = await admin.put(`/api/sync-targets/${st.id}`, { data: { name: `${name}-2`, interval_hours: 48 } })
    expect(updated.status()).toBe(200)
    expect(await updated.text()).toContain(`${name}-2`)

    for (const action of ['run', 'rebuild']) {
      const res = await admin.post(`/api/sync-targets/${st.id}/${action}`)
      expect(res.status(), action).toBe(500)
      expect(await res.text()).toContain('sync_failed')
    }
    expect((await editor.ctx.get('/api/sync-targets')).status()).toBe(403)
    expect((await admin.delete(`/api/sync-targets/${st.id}`)).status()).toBe(204)
    expect((await admin.post(`/api/sync-targets/${st.id}/run`)).status()).toBe(404)
    await editor.ctx.dispose()
  })
})
