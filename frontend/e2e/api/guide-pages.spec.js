import { test, expect } from '@playwright/test'
import { asAdmin, newToken, newUser, uniqueName } from '../api.js'
import { GUIDE_LANGUAGES, callTool, getPage, guidePage, guideSource, guideTree, walkTree } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

// 照 app/services/page_slug.py 的 rewrite_page_slugs：導覽檔裡用名稱互連，種進 wiki 時換成各頁的 slug
function linkToSlugs(md, slugs) {
  md = md.replace(/(!?\[\[)([^\]|]+)((?:\|[^\]]+)?\]\])/g, (whole, open, target, rest) => {
    const name = target.trim()
    if (!slugs[name]) return whole
    return `${open}${slugs[name]}${rest === ']]' ? `|${name}]]` : rest}`
  })
  return md.replace(/(\/(?:public\/)?page\/)([^\s/?#)\]"'<>]+)/g, (whole, prefix, target) => {
    const slug = slugs[decodeURIComponent(target)]
    return slug ? `${prefix}${slug}` : whole
  })
}

function* proseLines(md) {
  // 程式碼區塊裡的 shell 換行接續符號也是反斜線結尾，不算硬換行
  let fenced = false
  for (const line of md.split('\n')) {
    if (line.trimStart().startsWith('```')) fenced = !fenced
    else if (!fenced) yield line
  }
}

const isReadOnlyRefusal = async (res) => res.status() === 403 && (await res.json()).detail?.error === 'guide_page_read_only'

test.describe('the shipped guide', () => {
  test('every guide page holds the guide this release ships', async () => {
    const tree = await (await admin.get('/api/pages/tree')).json()
    const nodes = [...walkTree(tree)].map(([n]) => n)
    expect(nodes.filter((n) => typeof n.is_guide !== 'boolean').map((n) => n.slug)).toEqual([])

    const inGuideTrees = new Set()
    for (const lang of GUIDE_LANGUAGES) {
      const source = guideSource(lang)
      const pages = await guideTree(admin, lang)
      expect(pages.map((p) => p.title).sort(), lang).toEqual(source.map((p) => p.title).sort())
      const slugs = Object.fromEntries(source.map((p) => [p.name, pages.find((n) => n.title === p.title).slug]))
      for (const p of source) {
        const page = await getPage(admin, slugs[p.name])
        inGuideTrees.add(page.slug)
        expect(page.is_guide, `${lang}/${p.name}`).toBe(true)
        expect(page.content_md, `${lang}/${p.name}`).toBe(linkToSlugs(p.content, slugs))
      }
    }
    expect(nodes.filter((n) => n.is_guide && !inGuideTrees.has(n.slug)).map((n) => n.slug)).toEqual([])
  })

  test('guide pages use two-space hard breaks, not backslashes', async () => {
    for (const lang of GUIDE_LANGUAGES) {
      for (const node of await guideTree(admin, lang)) {
        const { content_md: md } = await getPage(admin, node.slug)
        expect([...proseLines(md)].filter((l) => l.endsWith('\\')), `${lang} ${node.title}`).toEqual([])
      }
    }
  })

  test("the zh-TW guide home is the predecessor's letter", async () => {
    expect((await guidePage(admin, 'zh-TW', 'index')).content_md).toContain('上一個坐在這個位子的人')
  })

  test('the photo the guide home shows is seeded and readable by an editor', async () => {
    const editor = await newUser(admin, 'editor')
    const res = await editor.ctx.get('/api/media/guide-story-coffee-machine.jpg')
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toBe('image/jpeg')
    await editor.ctx.dispose()
  })
})

// 平行執行的測試各用不同語言的導覽頁，互相不會改到同一頁
test.describe('guide pages are read-only', () => {
  test('content, title, drafts, editing and revert are refused but an unchanged save is allowed', async () => {
    const g = await guidePage(admin, 'zh-TW', 'shortcuts')
    expect(g.is_guide).toBe(true)
    const put = (data) => admin.put(`/api/pages/${g.slug}`, { data: { base_version: g.version, ...data } })
    expect(await isReadOnlyRefusal(await put({ content_md: `${g.content_md}x` }))).toBe(true)
    expect(await isReadOnlyRefusal(await put({ title: `${g.title}x` }))).toBe(true)
    expect((await put({ title: g.title, content_md: g.content_md })).status()).toBe(200)
    expect(await isReadOnlyRefusal(await admin.put(`/api/pages/${g.slug}/draft`, { data: { title: g.title, content_md: 'draft' } }))).toBe(true)
    expect(await isReadOnlyRefusal(await admin.post(`/api/pages/${g.slug}/editing`))).toBe(true)

    const versions = await (await admin.get(`/api/pages/${g.slug}/versions`)).json()
    expect(versions.is_guide).toBe(true)
    expect(versions.versions.length).toBeGreaterThan(0)
    const oldest = versions.versions.at(-1).version_num
    expect(await isReadOnlyRefusal(await admin.post(`/api/pages/${g.slug}/revert/${oldest}`, { data: { base_version: versions.page_version } }))).toBe(true)
    expect((await getPage(admin, g.slug)).content_md).toBe(g.content_md)
  })

  test('tags and comments still work on a guide page', async () => {
    const g = await guidePage(admin, 'en', 'shortcuts')
    const tag = uniqueName('gtag')
    expect([200, 201]).toContain((await admin.post(`/api/pages/${g.slug}/tags`, { data: { name: tag } })).status())
    expect([200, 204]).toContain((await admin.delete(`/api/pages/${g.slug}/tags/${tag}`)).status())
    const comment = await admin.post(`/api/pages/${g.slug}/comments`, { data: { content: uniqueName('guide comment') } })
    expect(comment.status()).toBe(201)
    await admin.delete(`/api/pages/${g.slug}/comments/${(await comment.json()).id}`)
  })

  test('a copy of a guide page is an ordinary editable page', async () => {
    const g = await guidePage(admin, 'ja', 'shortcuts')
    const res = await admin.post('/api/pages', { data: { title: `${g.title} (copy) ${uniqueName('c')}`, content_md: g.content_md } })
    expect(res.status()).toBe(201)
    const copy = await res.json()
    expect(copy.is_guide).toBe(false)
    expect((await admin.put(`/api/pages/${copy.slug}`, { data: { content_md: `${copy.content_md}\nedited\n`, base_version: copy.version } })).status()).toBe(200)
  })

  test('MCP cannot change a guide page but can tag it', async () => {
    const g = await guidePage(admin, 'ko', 'shortcuts')
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const update = await callTool(token, 'update_page', { slug: g.slug, content_md: 'mcp', base_version: g.version })
    expect(update.isError, update.raw).toBe(true)
    expect(update.raw).toContain('read-only')
    const firstLine = g.content_md.split('\n').find((l) => l.trim())
    const edit = await callTool(token, 'edit_page', { slug: g.slug, base_version: g.version, old_text: firstLine, new_text: `${firstLine}x` })
    expect(edit.isError, edit.raw).toBe(true)
    expect(edit.raw).toContain('read-only')
    const tags = await callTool(token, 'set_page_tags', { slug: g.slug, tags: [uniqueName('mcp')] })
    expect(tags.isError, tags.raw).toBe(false)
    await callTool(token, 'set_page_tags', { slug: g.slug, tags: [] })
    expect((await getPage(admin, g.slug)).content_md).toBe(g.content_md)
  })
})
