import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { createPage } from './lib.js'

test.describe('trash', () => {
  test('deleting a page trashes its subtree as one item that only restores as a whole', async () => {
    const admin = await asAdmin()
    const word = `w${randomBytes(5).toString('hex')}`
    const parent = await createPage(admin, uniqueName('parent'), word)
    const child = await createPage(admin, uniqueName('child'), '', { parent_id: parent.id })

    expect([200, 204]).toContain((await admin.delete(`/api/pages/${parent.slug}`)).status())
    expect((await admin.get(`/api/pages/${child.slug}`)).status()).toBe(404)
    const trash = await admin.get('/api/trash')
    expect(trash.status()).toBe(200)
    const items = (await trash.json()).items
    expect(items.find((i) => i.slug === parent.slug)).toMatchObject({ descendant_count: 1 })
    expect(items.map((i) => i.slug)).not.toContain(child.slug)
    expect((await admin.post(`/api/trash/${child.slug}/restore`)).status()).toBe(409)

    expect((await admin.post(`/api/trash/${parent.slug}/restore`)).status()).toBe(200)
    expect((await admin.get(`/api/pages/${child.slug}`)).status()).toBe(200)
    await expect.poll(async () => (await admin.get('/api/search', { params: { q: word } })).text()).toContain(parent.slug)
    await admin.dispose()
  })

  // #133：永久刪除無法復原，只有管理員能做
  test('an editor can trash their own page but only an admin can purge it', async () => {
    const admin = await asAdmin()
    const editor = await newUser(admin)
    const own = await createPage(editor.ctx, uniqueName('own'))
    expect([200, 204]).toContain((await editor.ctx.delete(`/api/pages/${own.slug}`)).status())
    expect((await editor.ctx.delete(`/api/trash/${own.slug}`)).status()).toBe(403)

    expect((await admin.delete(`/api/trash/${own.slug}`)).status()).toBe(204)
    expect(await (await admin.get('/api/trash')).text()).not.toContain(own.slug)
    await Promise.all([admin.dispose(), editor.ctx.dispose()])
  })
})
