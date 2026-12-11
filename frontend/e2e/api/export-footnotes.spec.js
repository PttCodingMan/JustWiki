import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'
import { PNG, createPage, getPage, uploadMedia } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

// 一張合法排版、一張數值超出範圍、一張想塞 style 與事件屬性的圖，加上兩個腳註
async function layoutPage() {
  const run = uniqueName('layout').replace('-', '')
  const { url } = await uploadMedia(admin, `${run}.png`, PNG, 'image/png')
  const md = `# ${run}

![ok](${url}){.wrap-left width=40% rotate=90 tilt=-30} wrapped text ${run}word

![bad](${url}){.wrap-left width=5% rotate=45 tilt=60}

![inj](${url}){width=40%;background:red tilt="3" onerror=x}

See note ${run}fn[^a] and another[^b].

[^a]: First note ${run}note
[^b]: Second note
`
  const page = await createPage(admin, `${run} layout`, md)
  return { run, page }
}

const tags = (html) => html.match(/<[a-z][^>]*>/gi) || []
const layoutWrappers = (html) => html.match(/<span class="jw-img[ "][^>]*>/g) || []

test.describe('image layout and footnotes in exports and search', () => {
  test('export keeps valid image layout and drops out-of-range values', async () => {
    const { page } = await layoutPage()
    const res = await admin.get(`/api/export/page/${page.slug}`)
    expect(res.status()).toBe(200)
    // 匯出的樣式表本身就有 .jw-img--r90 這些 class 名稱，所以只看包住圖片的那層標籤
    const [ok, bad, ...rest] = layoutWrappers(await res.text())
    expect(rest).toEqual([])
    expect(ok).toContain('jw-img--wrap-left')
    expect(ok).toContain('jw-img--r90')
    expect(ok).toContain('--jw-img-width:40%')
    expect(ok).toContain('--jw-img-tilt:-30deg')
    expect(bad).toBe('<span class="jw-img jw-img--wrap-left">')
  })

  test('a layout suffix with injected style or attributes never reaches a tag', async () => {
    const { page } = await layoutPage()
    const html = await (await admin.get(`/api/export/page/${page.slug}`)).text()
    expect(tags(html).filter((t) => t.includes('background:red') || /\sonerror\s*=/i.test(t))).toEqual([])
  })

  test('export renders footnotes and leaves no raw markers', async () => {
    const { run, page } = await layoutPage()
    const html = await (await admin.get(`/api/export/page/${page.slug}`)).text()
    expect(html.match(/<sup class="footnote-ref">/g)).toHaveLength(2)
    expect(html).toMatch(new RegExp(`<li id="fn1" class="footnote-item"><p>First note ${run}note `))
    expect(html).not.toContain('[^a]')
  })

  test('search finds the page by its text and footnote without showing the layout suffix', async () => {
    const { run, page } = await layoutPage()
    const res = await admin.get('/api/search', { params: { q: `${run}word` } })
    expect(res.status()).toBe(200)
    const snippets = JSON.stringify((await res.json()).results)
    expect(snippets).toContain(page.slug)
    // 不合法的 {…} 在閱讀頁就是一般文字，摘要照樣顯示；只有合法的排版後綴要拿掉
    for (const suffix of ['wrap-left', 'tilt=-30', 'rotate=90']) expect(snippets).not.toContain(suffix)
    expect(await (await admin.get('/api/search', { params: { q: `${run}note` } })).text()).toContain(page.slug)
  })

  test('the page keeps the layout suffix verbatim in its Markdown', async () => {
    const { page } = await layoutPage()
    expect((await getPage(admin, page.slug)).content_md).toContain('{.wrap-left width=40% rotate=90 tilt=-30}')
  })
})
