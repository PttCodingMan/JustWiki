import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, uniqueName } from '../api.js'
import { createPage, getPage, guidePage } from '../api/lib.js'

// 搬移、刪除、公開導覽頁會改到大家都看得到的導覽樹，所以放在 global 一個一個跑
let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('guide pages can still be shared, moved and deleted', () => {
  test('a guide page can be made public and read anonymously', async () => {
    const g = await guidePage(admin, 'zh-TW', 'shortcuts')
    try {
      const res = await admin.put(`/api/pages/${g.slug}`, { data: { is_public: true, base_version: g.version } })
      expect(res.status(), await res.text()).toBe(200)
      expect([1, true]).toContain((await res.json()).is_public)
      const anon = await anonymous()
      expect((await anon.get(`/api/public/pages/${g.slug}`)).status()).toBe(200)
      await anon.dispose()
    } finally {
      await admin.put(`/api/pages/${g.slug}`, { data: { is_public: false, base_version: (await getPage(admin, g.slug)).version } })
    }
  })

  test('a guide page can be moved under another page and back', async () => {
    const g = await guidePage(admin, 'zh-TW', 'shortcuts')
    const holder = await createPage(admin, uniqueName('holder'))
    try {
      const res = await admin.patch(`/api/pages/${g.slug}/move`, { data: { parent_id: holder.id } })
      expect(res.status(), await res.text()).toBe(200)
      expect((await getPage(admin, g.slug)).parent_id).toBe(holder.id)
    } finally {
      await admin.patch(`/api/pages/${g.slug}/move`, { data: { parent_id: g.parent_id, sort_order: g.sort_order } })
    }
    expect((await getPage(admin, g.slug)).parent_id).toBe(g.parent_id)
  })

  test('a deleted guide page restored from the trash is still a read-only guide page with its text', async () => {
    const g = await guidePage(admin, 'zh-TW', 'shortcuts')
    expect([200, 204]).toContain((await admin.delete(`/api/pages/${g.slug}`)).status())
    const res = await admin.post(`/api/trash/${g.slug}/restore`)
    expect(res.status(), await res.text()).toBe(200)
    const after = await getPage(admin, g.slug)
    expect(after.is_guide).toBe(true)
    expect(after.content_md).toBe(g.content_md)
  })
})
