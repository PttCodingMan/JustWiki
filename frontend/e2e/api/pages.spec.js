import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, uniqueName } from '../api.js'
import { editPage } from './core.js'
import { createPage } from './lib.js'

const richMarkdown = (word) => `# 標題一 ${word}

這是端對端測試頁面，關鍵字 ${word} 與中文詞彙「測試蘋果香蕉」。

:::info
提示區塊
:::

$$E=mc^2$$

\`\`\`mermaid
flowchart LR
  A[開始] --> B{判斷} --> C[結束]
\`\`\`

| a | b |
|---|---|
| 1 | 2 |
`

test.describe('pages', () => {
  test('a child page with wiki links shows up as backlink, child, and in the tree and graph', async () => {
    const admin = await asAdmin()
    const word = uniqueName('word')
    const parent = await createPage(admin, uniqueName('parent'), richMarkdown(word))
    const child = await createPage(admin, uniqueName('child'), `連到 [[${parent.slug}]] 以及 [[${parent.slug}#標題一-${word}|錨點]]`, { parent_id: parent.id })

    const page = await admin.get(`/api/pages/${parent.slug}`)
    expect(page.status()).toBe(200)
    expect((await page.json()).content_md).toContain(word)

    const backlinks = await (await admin.get(`/api/pages/${parent.slug}/backlinks`)).json()
    expect(backlinks.map((b) => b.slug)).toContain(child.slug)
    const children = await (await admin.get(`/api/pages/${parent.slug}/children`)).json()
    expect(children.map((c) => c.slug)).toContain(child.slug)
    const tree = await admin.get('/api/pages/tree')
    expect(tree.status()).toBe(200)
    expect(await tree.text()).toContain(parent.slug)
    expect((await admin.get('/api/pages/graph')).status()).toBe(200)
    await admin.dispose()
  })

  test('an update needs the current base_version; a stale one gets 409', async () => {
    const admin = await asAdmin()
    const page = await createPage(admin, uniqueName('page'), 'v1')
    const ok = await admin.put(`/api/pages/${page.slug}`, { data: { content_md: 'v2', base_version: page.version } })
    expect(ok.status(), await ok.text()).toBe(200)
    const stale = await admin.put(`/api/pages/${page.slug}`, { data: { content_md: 'stale', base_version: page.version } })
    expect(stale.status()).toBe(409)
    await admin.dispose()
  })

  test('one edit leaves one earlier version; diff shows the change and revert brings the old text back', async () => {
    const admin = await asAdmin()
    const word = uniqueName('second')
    const page = await createPage(admin, uniqueName('page'), 'first line\n')
    expect((await editPage(admin, page.slug, { content_md: `first line\n${word}\n` })).status()).toBe(200)

    const versions = await (await admin.get(`/api/pages/${page.slug}/versions`)).json()
    expect(versions.page_version).toBe(2)
    expect(versions.versions).toHaveLength(1)
    const earlier = versions.versions[0].version_num

    const diff = await admin.get(`/api/pages/${page.slug}/diff`, { params: { v1: earlier, v2: 2 } })
    expect(diff.status()).toBe(200)
    expect((await diff.json()).diff).toContain(`+${word}`)

    const revert = await admin.post(`/api/pages/${page.slug}/revert/${earlier}`, { data: { base_version: versions.page_version } })
    expect(revert.status(), await revert.text()).toBe(200)
    expect((await (await admin.get(`/api/pages/${page.slug}`)).json()).content_md).not.toContain(word)
    await admin.dispose()
  })

  test('a title over 500 characters is rejected', async () => {
    const admin = await asAdmin()
    expect((await admin.post('/api/pages', { data: { title: 'a'.repeat(501) } })).status()).toBe(422)
    await admin.dispose()
  })
})

test.describe('public pages', () => {
  test('a page is readable anonymously only while it is public', async () => {
    const admin = await asAdmin()
    const anon = await anonymous()
    const word = uniqueName('public')
    const page = await createPage(admin, uniqueName('page'), word)
    expect((await anon.get(`/api/public/pages/${page.slug}`)).status()).toBe(404)

    await editPage(admin, page.slug, { is_public: true })
    const shown = await anon.get(`/api/public/pages/${page.slug}`)
    expect(shown.status()).toBe(200)
    expect(await shown.text()).toContain(word)

    await editPage(admin, page.slug, { is_public: false })
    expect((await anon.get(`/api/public/pages/${page.slug}`)).status()).toBe(404)
    expect((await anon.get(`/api/pages/${page.slug}`)).status()).toBe(401)
    await Promise.all([admin.dispose(), anon.dispose()])
  })

  test('a page created as public is readable anonymously right away', async () => {
    const admin = await asAdmin()
    const anon = await anonymous()
    const page = await createPage(admin, uniqueName('page'), 'hi', { is_public: true })
    expect(page.is_public).toBeTruthy()
    expect((await anon.get(`/api/public/pages/${page.slug}`)).status()).toBe(200)
    await Promise.all([admin.dispose(), anon.dispose()])
  })
})
