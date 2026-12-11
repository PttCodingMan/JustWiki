import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { editPage } from './core.js'
import { createPage } from './lib.js'

test.describe('bookmarks', () => {
  test('a bookmark can be added, checked and removed', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'))
    expect([200, 201]).toContain((await reader.ctx.post(`/api/bookmarks/${page.slug}`)).status())
    const check = await reader.ctx.get(`/api/bookmarks/check/${page.slug}`)
    expect(check.status()).toBe(200)
    expect(await check.json()).toMatchObject({ bookmarked: true })
    expect([200, 204]).toContain((await reader.ctx.delete(`/api/bookmarks/${page.slug}`)).status())
    expect(await (await reader.ctx.get(`/api/bookmarks/check/${page.slug}`)).json()).toMatchObject({ bookmarked: false })
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})

test.describe('drafts and presence', () => {
  test('a draft is visible only to its author and can be deleted', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'))
    const draft = `/api/pages/${page.slug}/draft`

    const save = await reader.ctx.put(draft, { data: { title: 'draft', content_md: 'draft body', base_version: null } })
    expect([200, 204]).toContain(save.status())
    const mine = await reader.ctx.get(draft)
    expect(mine.status()).toBe(200)
    expect(await mine.text()).toContain('draft body')
    expect(await (await admin.get(draft)).text()).not.toContain('draft body')

    expect([200, 204]).toContain((await reader.ctx.delete(draft)).status())
    expect(await (await reader.ctx.get(draft)).text()).not.toContain('draft body')
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })

  test('someone editing the page shows up in the editors list until they stop', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'))
    await reader.ctx.post(`/api/pages/${page.slug}/editing`)
    const editors = await admin.get(`/api/pages/${page.slug}/editors`)
    expect(editors.status()).toBe(200)
    expect(await editors.text()).toContain(reader.username)
    await reader.ctx.delete(`/api/pages/${page.slug}/editing`)
    expect(await (await admin.get(`/api/pages/${page.slug}/editors`)).text()).not.toContain(reader.username)
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})

test.describe('watching and notifications', () => {
  test('a watcher is notified when the page is edited', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'), 'v1')
    expect([200, 201]).toContain((await reader.ctx.post(`/api/pages/${page.slug}/watch`)).status())
    await editPage(admin, page.slug, { content_md: 'v1\n\n通知測試\n' })
    await expect.poll(async () => (await reader.ctx.get('/api/notifications')).text()).toContain(page.slug)
    expect([200, 204]).toContain((await reader.ctx.post('/api/notifications/read-all')).status())
    expect([200, 204]).toContain((await reader.ctx.delete(`/api/pages/${page.slug}/watch`)).status())
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})

test.describe('thanks', () => {
  test('the page creator sees who thanked them', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'))
    expect([200, 201]).toContain((await reader.ctx.post(`/api/pages/${page.slug}/thanks`)).status())
    const thanks = await admin.get(`/api/pages/${page.slug}/thanks`)
    expect(thanks.status()).toBe(200)
    expect(await thanks.text()).toContain(reader.username)
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})

test.describe('reviews', () => {
  test('a page review can be set, verified and listed', async () => {
    const admin = await asAdmin()
    const me = await (await admin.get('/api/auth/me')).json()
    const page = await createPage(admin, uniqueName('page'))
    const set = await admin.put(`/api/pages/${page.slug}/review`, { data: { owner_id: me.id, interval_days: 30 } })
    expect(set.status(), await set.text()).toBe(200)
    expect((await admin.post(`/api/pages/${page.slug}/review/verify`)).status()).toBe(200)
    expect((await admin.get('/api/reviews')).status()).toBe(200)
    expect([200, 204]).toContain((await admin.delete(`/api/pages/${page.slug}/review`)).status())
    await admin.dispose()
  })
})
