import { test, expect } from '@playwright/test'
import { asAdmin, newUser } from '../api.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

function isZip(buffer) {
  return buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
}

test.describe('automatic backups', () => {
  test('settings can be changed and out-of-range keep is rejected', async () => {
    const before = await (await admin.get('/api/backup/auto')).json()
    const keep = before.keep === 100 ? 99 : before.keep + 1
    const interval = before.interval_hours === 720 ? 719 : before.interval_hours + 1
    try {
      const res = await admin.put('/api/backup/auto', { data: { keep, interval_hours: interval } })
      expect(res.status()).toBe(200)
      expect(await res.json()).toMatchObject({ keep, interval_hours: interval })
      expect((await admin.put('/api/backup/auto', { data: { keep: 0 } })).status()).toBe(422)
      expect((await (await admin.get('/api/backup/auto')).json()).keep).toBe(keep)
    } finally {
      await admin.put('/api/backup/auto', { data: { enabled: before.enabled, keep: before.keep, interval_hours: before.interval_hours } })
    }
  })

  test('a backup run now adds a downloadable zip', async () => {
    const before = await (await admin.get('/api/backup/auto')).json()
    // 執行備份會依 keep 輪替刪掉最舊的；新實例的預設 keep 夠放下多出來的這一份
    expect(before.backups.length).toBeLessThan(before.keep)
    const res = await admin.post('/api/backup/auto/run')
    expect(res.status(), await res.text()).toBe(200)
    const after = await res.json()
    expect(after.error).toBeFalsy()
    expect(after.backups).toHaveLength(before.backups.length + 1)

    const newest = after.backups.map((b) => b.name).sort().at(-1)
    const file = await admin.get(`/api/backup/auto/files/${newest}`)
    expect(file.status()).toBe(200)
    expect(isZip(await file.body())).toBe(true)
  })

  test('backup names cannot escape the backup directory', async () => {
    expect((await admin.get('/api/backup/auto/files/..%2Fjust-wiki.db')).status()).toBe(404)
  })

  test('an editor cannot run backups or restore one', async () => {
    const editor = await newUser(admin, 'editor')
    expect((await editor.ctx.post('/api/backup/auto/run')).status()).toBe(403)
    const restore = await editor.ctx.post('/api/backup/restore', { multipart: { file: { name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') } } })
    expect(restore.status()).toBe(403)
    await editor.ctx.dispose()
  })
})

test.describe('git backups', () => {
  test('a git backup remote is validated and an unreachable one reports the failure', async () => {
    const before = await admin.get('/api/backup/git')
    expect(before.status()).toBe(200)
    const original = await before.json()
    try {
      expect([400, 422]).toContain((await admin.put('/api/backup/git', { data: { remote: 'file:///etc' } })).status())
      const saved = await admin.put('/api/backup/git', { data: { remote: 'https://e2e-nowhere.invalid/repo.git', branch: 'main', enabled: false } })
      expect(saved.status(), await saved.text()).toBe(200)
      const run = await admin.post('/api/backup/git/run')
      expect([400, 409, 500, 502]).toContain(run.status())
      expect(await run.text()).not.toBe('')
    } finally {
      await admin.put('/api/backup/git', { data: { remote: original.remote, branch: original.branch, enabled: original.enabled } })
    }
  })
})
