import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'
import { editPage } from './core.js'
import { PNG, createPage } from './lib.js'

test.describe('media', () => {
  test('an uploaded image can be fetched back and referenced from a page', async () => {
    const admin = await asAdmin()
    const upload = await admin.post('/api/media/upload', {
      multipart: { file: { name: `${uniqueName('img')}.png`, mimeType: 'image/png', buffer: PNG } },
    })
    expect(upload.status(), await upload.text()).toBe(201)
    const { url } = await upload.json()

    const fetched = await admin.get(url)
    expect(fetched.status()).toBe(200)
    expect((await fetched.body()).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const page = await createPage(admin, uniqueName('page'))
    const res = await editPage(admin, page.slug, { content_md: `![img](${url})` })
    expect(res.status()).toBe(200)
    await admin.dispose()
  })
})
