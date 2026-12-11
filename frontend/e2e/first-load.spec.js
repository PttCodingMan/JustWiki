import { expect } from '@playwright/test'
import { gzipSync } from 'node:zlib'
import { createPage } from './helpers.js'
import { collectProblems, freshContext, test } from './ui/lib.js'

// 第一次打開頁面只載入需要的程式：數學、編輯器、QR code 都按需載入

// 正式映像檔用 gzip -9 預先壓好 dist（見 Dockerfile）；本機直接送原檔，所以照同樣壓法算傳輸量
const WIRE_BUDGET = 450 * 1024

async function createPublicPage(page, title, markdown) {
  const res = await page.request.post('/api/pages', { headers: { Origin: test.info().project.use.baseURL }, data: { title, content_md: markdown, is_public: true } })
  if (!res.ok()) throw new Error(`create page failed: ${res.status()} ${await res.text()}`)
  return (await res.json()).slug
}

async function loadAnonymously(browser, slug) {
  const context = await freshContext(browser)
  const page = await context.newPage()
  const problems = collectProblems(page)
  const scripts = []
  page.on('response', (r) => { if (r.request().resourceType() === 'script') scripts.push(r) })
  await page.goto(`/page/${slug}`)
  const viewer = page.locator('.markdown-viewer').first()
  await viewer.waitFor()
  // 要確認某些程式「沒有」載入只能等一段時間；閒置時的預先載入在這段時間內就會發生
  await page.waitForTimeout(2500)
  const names = scripts.map((r) => new URL(r.url()).pathname.split('/').pop())
  let wire = 0
  for (const r of scripts) wire += gzipSync(await r.body(), { level: 9 }).length
  const result = { names, wire, text: await viewer.innerText(), katex: await page.locator('.katex').count(), problems }
  await context.close()
  return result
}

test.describe('first load', () => {
  test('a plain public page loads no math, editor or QR code script and stays under the size budget', async ({ page, browser }) => {
    const slug = await createPublicPage(page, 'Plain public', '只有文字。')
    const load = await loadAnonymously(browser, slug)
    expect(load.names.filter((n) => /katex|PageEdit|NewPage|qrcode/i.test(n))).toEqual([])
    expect(load.wire).toBeGreaterThan(0)
    expect(load.wire).toBeLessThan(WIRE_BUDGET)
    expect(load.problems).toEqual([])
  })

  test('a page with math loads KaTeX on demand and shows rendered math', async ({ page, browser }) => {
    const slug = await createPublicPage(page, 'Math public', '$$E=mc^2$$\n\n行內 $a^2+b^2$ 也有。')
    const load = await loadAnonymously(browser, slug)
    expect(load.names.some((n) => /katex/i.test(n))).toBe(true)
    expect(load.katex).toBeGreaterThanOrEqual(2)
    expect(load.text).not.toContain('$$')
    expect(load.text).not.toContain('$a^2')
    expect(load.problems).toEqual([])
  })

  test('someone who can edit gets the editor script prefetched while the page is idle', async ({ page }) => {
    const slug = await createPage(page, 'Prefetch', '只有文字。')
    const prefetched = page.waitForRequest((r) => /\/PageEdit-[^/]*\.js$/.test(r.url()), { timeout: 15_000 })
    await page.goto(`/page/${slug}`)
    await page.locator('.markdown-viewer').first().waitFor()
    await prefetched
  })
})
