import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { asAdmin, uniqueName } from '../api.js'
import { createPage } from './lib.js'

// 每個測試用自己的隨機字詞，平行跑的其他頁面不會擠進結果
const latinWord = () => `w${randomBytes(5).toString('hex')}`
const cjkWord = () => String.fromCodePoint(...[...randomBytes(4)].map((b) => 0x4e00 + b * 64 + (b % 61)))

const searchSlugs = async (ctx, params) => {
  const res = await ctx.get('/api/search', { params })
  expect(res.status()).toBe(200)
  return (await res.json()).results.map((r) => r.slug)
}

test.describe('search', () => {
  test('finds a page by an English word in its body', async () => {
    const admin = await asAdmin()
    const word = latinWord()
    const page = await createPage(admin, uniqueName('page'), `關鍵字 ${word} 在這裡`)
    await expect.poll(() => searchSlugs(admin, { q: word })).toContain(page.slug)
    await admin.dispose()
  })

  test('finds a page by Chinese words inside a longer Chinese phrase', async () => {
    const admin = await asAdmin()
    const word = cjkWord()
    const page = await createPage(admin, uniqueName('page'), `中文詞彙「測試${word}結束」`)
    await expect.poll(() => searchSlugs(admin, { q: word })).toContain(page.slug)
    await admin.dispose()
  })

  test('a multi-word query with an unknown word falls back to pages matching the known word', async () => {
    const admin = await asAdmin()
    const word = latinWord()
    const page = await createPage(admin, uniqueName('page'), `關鍵字 ${word} 在這裡`)
    await expect.poll(() => searchSlugs(admin, { q: `${word} 不存在的字zzqq` })).toContain(page.slug)
    await admin.dispose()
  })
})

test.describe('tags', () => {
  test('a tag can be added, searched by, and removed', async () => {
    const admin = await asAdmin()
    const page = await createPage(admin, uniqueName('page'))
    const tag = uniqueName('tag')
    const add = await admin.post(`/api/pages/${page.slug}/tags`, { data: { name: tag } })
    expect([200, 201]).toContain(add.status())
    expect(await searchSlugs(admin, { tag })).toContain(page.slug)

    const remove = await admin.delete(`/api/pages/${page.slug}/tags/${tag}`)
    expect([200, 204]).toContain(remove.status())
    expect(await searchSlugs(admin, { tag })).not.toContain(page.slug)
    await admin.dispose()
  })
})
