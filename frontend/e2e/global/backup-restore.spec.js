import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

const zipUpload = (name, buffer, mimeType = 'application/zip') => ({ multipart: { file: { name, mimeType, buffer } } })

test.describe('restoring a backup', () => {
  test('a file that is not a zip, or a broken zip, is refused', async () => {
    expect((await admin.post('/api/backup/restore', zipUpload('x.txt', Buffer.from('hello'), 'text/plain'))).status()).toBe(400)
    expect((await admin.post('/api/backup/restore', zipUpload('x.zip', Buffer.from('not a zip')))).status()).toBe(400)
  })

  test('a downloaded backup brings the site back to that moment and keeps the admin signed in', async () => {
    const before = await (await admin.post('/api/pages', { data: { title: uniqueName('before-backup'), content_md: 'kept' } })).json()
    const snapshot = await admin.get('/api/backup')
    expect(snapshot.status()).toBe(200)
    const after = await (await admin.post('/api/pages', { data: { title: uniqueName('after-backup'), content_md: 'gone' } })).json()

    const res = await admin.post('/api/backup/restore', zipUpload('snap.zip', await snapshot.body()))
    expect(res.status(), await res.text()).toBe(200)
    expect((await admin.get(`/api/pages/${before.slug}`)).status()).toBe(200)
    expect((await admin.get(`/api/pages/${after.slug}`)).status()).toBe(404)

    // 後面的 global 測試沿用同一份 admin cookie：還原後那個登入還要有效
    const fresh = await asAdmin()
    expect((await fresh.get('/api/auth/me')).status()).toBe(200)
    await fresh.dispose()
  })
})
