import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { zipEntryNames } from './core.js'

test.describe('templates', () => {
  test('an admin can create, list and delete a template', async () => {
    const admin = await asAdmin()
    const name = uniqueName('tpl')
    const created = await admin.post('/api/templates', { data: { name, content_md: '# tpl' } })
    expect(created.status(), await created.text()).toBe(201)
    const { id } = await created.json()
    const list = await admin.get('/api/templates')
    expect(list.status()).toBe(200)
    expect(await list.text()).toContain(name)
    expect([200, 204]).toContain((await admin.delete(`/api/templates/${id}`)).status())
    expect(await (await admin.get('/api/templates')).text()).not.toContain(name)
    await admin.dispose()
  })

  // #133：範本是全站共用的，只有管理員能建
  test('an editor cannot create a template', async () => {
    const admin = await asAdmin()
    const editor = await newUser(admin)
    const res = await editor.ctx.post('/api/templates', { data: { name: uniqueName('tpl'), content_md: 'x' } })
    expect(res.status()).toBe(403)
    await Promise.all([admin.dispose(), editor.ctx.dispose()])
  })
})

test.describe('webhooks', () => {
  test('a webhook pointing at a loopback address is rejected', async () => {
    const admin = await asAdmin()
    const res = await admin.post('/api/webhooks', { data: { name: uniqueName('wh'), url: 'http://127.0.0.1:8000/x' } })
    expect([400, 422]).toContain(res.status())
    await admin.dispose()
  })
})

test.describe('admin pages', () => {
  test('dashboard stats, activity and the user list answer for an admin', async () => {
    const admin = await asAdmin()
    expect((await admin.get('/api/dashboard/stats')).status()).toBe(200)
    expect((await admin.get('/api/activity')).status()).toBe(200)
    expect((await admin.get('/api/users')).status()).toBe(200)
    await admin.dispose()
  })

  test('a non-admin is refused the user list and backup download', async () => {
    const admin = await asAdmin()
    const editor = await newUser(admin)
    expect((await editor.ctx.get('/api/users')).status()).toBe(403)
    expect((await editor.ctx.get('/api/backup')).status()).toBe(403)
    await Promise.all([admin.dispose(), editor.ctx.dispose()])
  })

  test('the backup download is a zip holding the database, and auto-backup settings can be read', async () => {
    const admin = await asAdmin()
    const res = await admin.get('/api/backup')
    expect(res.status()).toBe(200)
    expect(zipEntryNames(await res.body()).some((n) => n.endsWith('.db'))).toBe(true)
    expect((await admin.get('/api/backup/auto')).status()).toBe(200)
    await admin.dispose()
  })
})
