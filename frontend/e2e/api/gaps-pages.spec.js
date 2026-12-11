import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, newUser, uniqueName } from '../api.js'
import { adminCookieHeader, baseURL, createPage, getPage, hideFromOthers } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('health and stats', () => {
  test('health answers GET and HEAD without signing in', async () => {
    const anon = await anonymous()
    expect((await (await anon.get('/api/health')).json()).status).toBe('ok')
    expect((await anon.head('/api/health')).status()).toBe(200)
    await anon.dispose()
  })

  test('activity stats are returned to an admin', async () => {
    const res = await admin.get('/api/activity/stats')
    expect(res.status()).toBe(200)
    expect(typeof await res.json()).toBe('object')
  })

  test('the tag list includes a tag just added to a page', async () => {
    const page = await createPage(admin, uniqueName('tagged'), 'x')
    const tag = uniqueName('tag')
    expect((await admin.post(`/api/pages/${page.slug}/tags`, { data: { name: tag } })).ok()).toBe(true)
    const res = await admin.get('/api/tags')
    expect(res.status()).toBe(200)
    expect(await res.text()).toContain(tag)
  })
})

test.describe('versions and permissions', () => {
  test('an earlier version can be read and a missing one is 404', async () => {
    const page = await createPage(admin, uniqueName('versioned'), 'first')
    await admin.put(`/api/pages/${page.slug}`, { data: { content_md: 'second', base_version: page.version } })
    const res = await admin.get(`/api/pages/${page.slug}/versions/1`)
    expect(res.status()).toBe(200)
    expect((await res.json()).content_md).toBe('first')
    expect((await admin.get(`/api/pages/${page.slug}/versions/99`)).status()).toBe(404)
  })

  test('an editor sees write permission on an open page and nothing on a hidden one', async () => {
    const page = await createPage(admin, uniqueName('acl'), 'x')
    const editor = await newUser(admin, 'editor')
    expect((await admin.get(`/api/pages/${page.slug}/acl`)).status()).toBe(200)
    const open = await editor.ctx.get(`/api/pages/${page.slug}/my-permission`)
    expect(open.status()).toBe(200)
    expect(await open.text()).toContain('write')

    await hideFromOthers(admin, page.slug)
    const hidden = await editor.ctx.get(`/api/pages/${page.slug}/my-permission`)
    // 看不到的頁面不能洩漏存在：拒絕，或回報沒有權限
    expect([403, 404].includes(hidden.status()) || (await hidden.text()).includes('none'), `${hidden.status()} ${await hidden.text()}`).toBe(true)
    expect([403, 404]).toContain((await editor.ctx.get(`/api/pages/${page.slug}/acl`)).status())
    await editor.ctx.dispose()
  })
})

test.describe('comments', () => {
  test('a resolved thread can be reopened', async () => {
    const page = await createPage(admin, uniqueName('comments'), 'x')
    const c = await (await admin.post(`/api/pages/${page.slug}/comments`, { data: { content: 'thread' } })).json()
    const thread = async () => (await (await admin.get(`/api/pages/${page.slug}/comments`)).json()).comments.find((x) => x.id === c.id)
    await admin.post(`/api/pages/${page.slug}/comments/${c.id}/resolve`)
    expect((await thread()).resolved_at).toBeTruthy()
    const res = await admin.delete(`/api/pages/${page.slug}/comments/${c.id}/resolve`)
    expect([200, 204]).toContain(res.status())
    expect((await thread()).resolved_at).toBeFalsy()
  })

  test('editors delete only their own comments and admins delete any', async () => {
    const page = await createPage(admin, uniqueName('comments'), 'x')
    const editor = await newUser(admin, 'editor')
    const mine = await (await admin.post(`/api/pages/${page.slug}/comments`, { data: { content: 'admin says' } })).json()
    const theirs = await (await editor.ctx.post(`/api/pages/${page.slug}/comments`, { data: { content: 'editor says' } })).json()
    expect((await editor.ctx.delete(`/api/pages/${page.slug}/comments/${mine.id}`)).status()).toBe(403)
    expect((await editor.ctx.delete(`/api/pages/${page.slug}/comments/${theirs.id}`)).status()).toBe(204)
    expect((await admin.delete(`/api/pages/${page.slug}/comments/${mine.id}`)).status()).toBe(204)
    await editor.ctx.dispose()
  })

  test('the comment event stream opens as server-sent events', async () => {
    const page = await createPage(admin, uniqueName('stream'), 'x')
    const abort = new AbortController()
    try {
      const res = await fetch(`${baseURL()}/api/pages/${page.slug}/comments/events`, {
        headers: { Cookie: adminCookieHeader() },
        signal: abort.signal,
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/event-stream')
    } finally {
      abort.abort()
    }
  })
})

test.describe('thanks, watching and notifications', () => {
  test('withdrawn thanks bring the count back to zero', async () => {
    const page = await createPage(admin, uniqueName('thanks'), 'x')
    const editor = await newUser(admin, 'editor')
    await editor.ctx.post(`/api/pages/${page.slug}/thanks`)
    expect([200, 204]).toContain((await editor.ctx.delete(`/api/pages/${page.slug}/thanks`)).status())
    expect((await (await admin.get(`/api/pages/${page.slug}/thanks`)).json()).count ?? 0).toBe(0)
    await editor.ctx.dispose()
  })

  test('a watcher is notified of an edit and can mark it read, nobody else can', async () => {
    const page = await createPage(admin, uniqueName('watched'), 'v1')
    const editor = await newUser(admin, 'editor')
    expect((await (await editor.ctx.get(`/api/pages/${page.slug}/watch`)).json()).watching).toBe(false)
    await editor.ctx.post(`/api/pages/${page.slug}/watch`)
    expect((await (await editor.ctx.get(`/api/pages/${page.slug}/watch`)).json()).watching).toBe(true)

    const current = await getPage(admin, page.slug)
    await admin.put(`/api/pages/${page.slug}`, { data: { content_md: 'v2', base_version: current.version } })
    const noteFor = async () => (await (await editor.ctx.get('/api/notifications')).json()).items.find((n) => n.page_slug === page.slug)
    await expect.poll(noteFor).toBeTruthy()
    const note = await noteFor()

    expect((await admin.post(`/api/notifications/${note.id}/read`)).status()).toBe(404)
    expect([200, 204]).toContain((await editor.ctx.post(`/api/notifications/${note.id}/read`)).status())
    expect((await noteFor()).read_at).toBeTruthy()
    await editor.ctx.dispose()
  })

  test('a bookmarked page shows in the bookmark list', async () => {
    const page = await createPage(admin, uniqueName('bookmarked'), 'x')
    const editor = await newUser(admin, 'editor')
    await editor.ctx.post(`/api/bookmarks/${page.slug}`)
    const res = await editor.ctx.get('/api/bookmarks')
    expect(res.status()).toBe(200)
    expect(await res.text()).toContain(page.slug)
    await editor.ctx.delete(`/api/bookmarks/${page.slug}`)
    expect(await (await editor.ctx.get('/api/bookmarks')).text()).not.toContain(page.slug)
    await editor.ctx.dispose()
  })
})
