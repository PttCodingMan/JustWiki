import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'
import { makeZip, zipEntryNames } from './core.js'
import { createPage } from './lib.js'

test.describe('export', () => {
  test('a page exports as an HTML document', async () => {
    const admin = await asAdmin()
    const page = await createPage(admin, uniqueName('page'), 'body')
    const res = await admin.get(`/api/export/page/${page.slug}`)
    expect(res.status()).toBe(200)
    expect((await res.text()).toLowerCase()).toContain('<html')
    await admin.dispose()
  })

  test('the whole site exports as a zip', async () => {
    // 整站匯出把每一頁都轉成 HTML，花的時間跟頁數成正比；和其他平行測試一起跑時頁數多、CPU 也被分走，30 秒不夠
    test.setTimeout(120_000)
    const admin = await asAdmin()
    const res = await admin.get('/api/export/site')
    expect(res.status()).toBe(200)
    expect(zipEntryNames(await res.body()).length).toBeGreaterThan(0)
    await admin.dispose()
  })
})

test.describe('import', () => {
  test('a Markdown zip imports under the chosen parent page', async () => {
    const admin = await asAdmin()
    const parent = await createPage(admin, uniqueName('parent'))
    const folder = uniqueName('imp')
    const zip = makeZip({
      [`${folder}/首頁.md`]: `# 匯入首頁\n連到 [其他](其他.md) ${folder}`,
      [`${folder}/其他.md`]: '# 其他\n內容',
    })
    const res = await admin.post('/api/import', {
      multipart: { file: { name: `${folder}.zip`, mimeType: 'application/zip', buffer: zip }, source: 'auto', parent_slug: parent.slug },
    })
    expect([200, 201], await res.text()).toContain(res.status())
    const children = await (await admin.get(`/api/pages/${parent.slug}/children`)).json()
    expect(children.length).toBeGreaterThanOrEqual(2)
    await admin.dispose()
  })
})
