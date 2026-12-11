import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'
import { createPage, getPage } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

async function stickyPage() {
  const word = uniqueName('st').replace('-', '')
  const md = `Right side\n\n:::sticky\nRight-hand note ${word}\n:::\n\nLeft side\n\n:::sticky left\nLeft-hand note\n:::\n\n:::sticky up\nUnknown direction\n:::\n`
  return { word, md, page: await createPage(admin, uniqueName('sticky'), md) }
}

test.describe('sticky notes outside the editor', () => {
  test('sticky note Markdown is saved verbatim', async () => {
    const { md, page } = await stickyPage()
    expect((await getPage(admin, page.slug)).content_md.trim()).toBe(md.trim())
  })

  test('export renders right and left sticky notes, an unknown side on the right, and no raw markers', async () => {
    const { word, page } = await stickyPage()
    const html = await (await admin.get(`/api/export/page/${page.slug}`)).text()
    // 匯出的樣式表本身就有 .sticky-note--left 這些 class 名稱，所以看的是便利貼元素
    const sides = (html.match(/<div class="sticky-note [^"]*"/g) || []).map((d) => d.match(/sticky-note--(left|right)/)?.[1])
    expect(sides).toEqual(['right', 'left', 'right'])
    expect(html).toContain(`Right-hand note ${word}`)
    expect(html).not.toContain(':::sticky')
  })

  test('search finds sticky note text without the marker', async () => {
    const { word, page } = await stickyPage()
    const res = await (await admin.get('/api/search', { params: { q: word } })).text()
    expect(res).toContain(page.slug)
    expect(res).not.toContain(':::sticky')
  })
})
