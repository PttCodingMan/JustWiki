import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { createPage } from './lib.js'

test.describe('page permissions and groups', () => {
  test('a restricted page is hidden until a group the reader belongs to is granted read, which still does not allow writing', async () => {
    const admin = await asAdmin()
    const me = await (await admin.get('/api/auth/me')).json()
    const reader = await newUser(admin)
    const word = `w${randomBytes(5).toString('hex')}`
    const page = await createPage(admin, uniqueName('page'), word)
    const adminOnly = { principal_type: 'user', principal_id: me.id, permission: 'manage' }

    const group = await admin.post('/api/groups', { data: { name: uniqueName('grp') } })
    expect(group.status()).toBe(201)
    const { id: gid } = await group.json()
    expect((await admin.post(`/api/groups/${gid}/members`, { data: { user_id: reader.id } })).status()).toBe(201)

    expect((await admin.put(`/api/pages/${page.slug}/acl`, { data: { rows: [adminOnly] } })).status()).toBe(200)
    expect([403, 404]).toContain((await reader.ctx.get(`/api/pages/${page.slug}`)).status())
    // 管理員看得到，確認搜尋確實找得到這頁，讀者那邊沒出現才有意義
    await expect.poll(async () => (await admin.get('/api/search', { params: { q: word } })).text()).toContain(page.slug)
    expect(await (await reader.ctx.get('/api/search', { params: { q: word } })).text()).not.toContain(page.slug)

    const grant = await admin.put(`/api/pages/${page.slug}/acl`, {
      data: { rows: [adminOnly, { principal_type: 'group', principal_id: gid, permission: 'read' }] },
    })
    expect(grant.status()).toBe(200)
    expect((await reader.ctx.get(`/api/pages/${page.slug}`)).status()).toBe(200)
    expect((await reader.ctx.put(`/api/pages/${page.slug}`, { data: { content_md: 'x' } })).status()).toBe(403)

    expect((await admin.delete(`/api/pages/${page.slug}/acl`)).status()).toBe(200)
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})
