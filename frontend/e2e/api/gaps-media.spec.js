import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, newUser, uniqueName } from '../api.js'
import { PNG, uploadMedia } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

async function mediaId(filename) {
  return (await (await admin.get('/api/media')).json()).find((m) => m.filename === filename).id
}

test.describe('media files', () => {
  test('an uploaded file downloads unchanged with nosniff', async () => {
    const up = await uploadMedia(admin, `${uniqueName('img')}.png`, PNG, 'image/png')
    const res = await admin.get(up.url)
    expect(res.status()).toBe(200)
    expect(Buffer.compare(await res.body(), PNG)).toBe(0)
    expect(res.headers()['x-content-type-options']).toBe('nosniff')
  })

  test('a path traversal in the media name is rejected', async () => {
    expect([400, 404]).toContain((await admin.get('/api/media/..%2Fjust-wiki.db')).status())
  })

  test('media used by a live page cannot be deleted until the page is gone', async () => {
    const up = await uploadMedia(admin, `${uniqueName('img')}.png`, PNG, 'image/png')
    const filename = up.url.split('/').at(-1)
    const id = await mediaId(filename)
    const page = await (await admin.post('/api/pages', { data: { title: uniqueName('uses-img'), content_md: `![x](${up.url})` } })).json()
    expect((await admin.delete(`/api/media/${id}`)).status()).toBe(409)

    await admin.delete(`/api/pages/${page.slug}`)
    await admin.delete(`/api/trash/${page.slug}`)
    expect((await admin.delete(`/api/media/${id}`)).status()).toBe(204)
    expect((await admin.get(up.url)).status()).toBe(404)
  })

  test('an editor cannot delete media', async () => {
    const editor = await newUser(admin, 'editor')
    const up = await uploadMedia(admin, `${uniqueName('img')}.png`, PNG, 'image/png')
    expect((await editor.ctx.delete(`/api/media/${await mediaId(up.url.split('/').at(-1))}`)).status()).toBe(403)
    await editor.ctx.dispose()
  })

  test('media a signed-in user viewed is not served to an anonymous visitor', async () => {
    const up = await uploadMedia(admin, `${uniqueName('img')}.png`, PNG, 'image/png')
    expect((await admin.get(up.url)).status()).toBe(200)
    const anon = await anonymous()
    expect([401, 403, 404]).toContain((await anon.get(up.url)).status())
    await anon.dispose()
  })
})
