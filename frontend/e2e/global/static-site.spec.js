import { test, expect } from '@playwright/test'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { asAdmin, uniqueName } from '../api.js'
import { collectProblems } from '../ui/lib.js'
import { PYTHON, SERVER_ENV } from '../../playwright.config.js'

// 把測試實例的公開頁面發布成靜態網站，再用一台照 GitHub Pages 規則回應的靜態伺服器實際瀏覽：
// 站台放在網域根目錄和子路徑各一份。會改全站的首頁設定，所以放在 global。

const BACKEND = fileURLToPath(new URL('../../../backend', import.meta.url))
const BUILD = `
import asyncio, sys
from pathlib import Path
from app.database import boot_db_context, close_db
from app.services import static_publish

async def main():
    async with boot_db_context():
        await static_publish.build_site(Path(sys.argv[1]), sys.argv[2])
    await close_db()

asyncio.run(main())
`
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain',
}

async function isFile(path) {
  try { return (await stat(path)).isFile() } catch { return false }
}

// GitHub Pages：/a/ 給 a/index.html，/a/b 沒有檔案就找 a/b.html，都沒有回 404.html 和 404
function serve(root, base) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    let path = decodeURIComponent(url.pathname)
    if (!path.startsWith(base)) path = null
    else path = path.slice(base.length)
    const candidates = path === null ? [] : [path.endsWith('/') || path === '' ? `${path}index.html` : path, `${path}.html`]
    for (const rel of candidates) {
      const file = resolve(root, rel)
      if ((file + sep).startsWith(root + sep) && await isFile(file)) {
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' })
        res.end(await readFile(file))
        return
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/html' })
    res.end(await readFile(join(root, '404.html')))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

const GUIDE = (word) => `摺紙鶴的步驟，關鍵字 ${word}。

$$E=mc^2$$

\`\`\`mermaid
flowchart LR
  A[開始] --> B[結束]
\`\`\`

\`\`\`python
print("hi")
\`\`\`
`

const SITES = [
  { name: 'at the root of its domain', base: '/' },
  { name: 'under a sub-path', base: '/notes/' },
]

test.describe('static site', () => {
  const pages = {}
  const word = uniqueName('origami').replace('-', '')
  let admin

  test.beforeAll(async () => {
    admin = await asAdmin()
    const create = async (title, content, isPublic) => {
      const res = await admin.post('/api/pages', { data: { title, content_md: content, is_public: isPublic } })
      expect(res.status()).toBe(201)
      return (await res.json()).slug
    }
    pages.secretTitle = uniqueName('Secret plan')
    pages.secret = await create(pages.secretTitle, 'SECRET body\n', false)
    pages.guideTitle = uniqueName('Folding guide')
    pages.guide = await create(pages.guideTitle, GUIDE(word), true)
    pages.homeTitle = uniqueName('Ink home')
    pages.home = await create(
      pages.homeTitle,
      `Read [[${pages.guide}|the guide]], not [[${pages.secret}|the plan]].\n`,
      true,
    )
    const res = await admin.put('/api/settings', { data: { home_page_slug: pages.home } })
    expect(res.ok()).toBe(true)

    // 一個公開的部落格，文章多到要分兩頁；第一篇另有一個別名網址
    pages.blogTitle = uniqueName('Field notes')
    pages.blog = await create(pages.blogTitle, 'Notes from the workshop.\n', true)
    expect((await admin.put(`/api/pages/${pages.blog}`, { data: { is_blog: true } })).ok()).toBe(true)
    const blogId = (await (await admin.get(`/api/pages/${pages.blog}`)).json()).id
    pages.posts = []
    for (let day = 1; day <= 22; day += 1) {
      const r = await admin.post('/api/pages', { data: {
        title: `Entry ${String(day).padStart(2, '0')}`, content_md: `Entry ${day}.\n`, parent_id: blogId,
        is_public: true, published_at: `2025-03-${String(day).padStart(2, '0')}T09:00:00`,
      } })
      expect(r.status()).toBe(201)
      pages.posts.push((await r.json()).slug)
    }
    pages.alias = uniqueName('first-entry')
    const alias = await admin.post(`/api/pages/${pages.posts[0]}/aliases`, { data: { path: `/${pages.alias}` } })
    expect(alias.status()).toBe(201)
  })

  test.afterAll(async () => {
    await admin.put('/api/settings', { data: { home_page_slug: '' } })
    await admin.dispose()
  })

  for (const { name, base } of SITES) {
    test.describe(name, () => {
      let dir
      let server
      let origin

      test.beforeAll(async () => {
        dir = await mkdtemp(join(tmpdir(), 'justwiki-static-e2e-'))
        server = await serve(join(dir, 'site'), base)
        origin = `http://127.0.0.1:${server.address().port}`
        await promisify(execFile)(PYTHON, ['-c', BUILD, join(dir, 'site'), `${origin}${base}`], {
          cwd: BACKEND, env: { ...process.env, ...SERVER_ENV },
        })
      })

      test.afterAll(async () => {
        server?.close()
        await rm(dir, { recursive: true, force: true })
      })

      test('opens the home page with no way to sign in and only public pages', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
        const page = await context.newPage()
        const problems = collectProblems(page)
        await page.goto(`${origin}${base}`)

        await expect(page.getByRole('heading', { level: 1, name: pages.homeTitle })).toBeVisible()
        await expect(page.getByRole('complementary').getByRole('link', { name: pages.guideTitle })).toBeVisible()
        await expect(page.getByText(pages.secretTitle)).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0)
        // 沒公開的頁面不留連結，只剩文字
        await expect(page.getByText('the plan')).toBeVisible()
        await expect(page.getByRole('link', { name: 'the plan' })).toHaveCount(0)
        expect(problems).toEqual([])
        await context.close()
      })

      test('follows a wikilink under the site path and opens the page again from its own address', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
        const page = await context.newPage()
        const problems = collectProblems(page)
        await page.goto(`${origin}${base}`)
        await page.getByRole('link', { name: 'the guide' }).click()
        await expect(page).toHaveURL(`${origin}${base}page/${pages.guide}`)
        await expect(page.getByRole('heading', { level: 1, name: pages.guideTitle })).toBeVisible()

        const res = await page.reload()
        expect(res.status()).toBe(200)
        const viewer = page.locator('[data-reading-body] .markdown-viewer')
        await expect(viewer.locator('.katex').first()).toBeVisible()
        await expect(viewer.locator('.mermaid-block svg')).toContainText('結束')
        await expect(viewer.locator('pre code').first()).toContainText('print')
        expect(await page.locator('meta[property="og:url"]').getAttribute('content')).toBe(`${origin}${base}page/${pages.guide}`)
        expect(problems).toEqual([])
        await context.close()
      })

      test('finds a page by a Chinese word in its text', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
        const page = await context.newPage()
        await page.goto(`${origin}${base}`)
        await page.locator('main').waitFor()
        await page.keyboard.press('Control+k')
        const dialog = page.getByRole('dialog', { name: 'Search' })
        await expect(dialog.getByRole('textbox')).toBeFocused()
        await dialog.getByRole('textbox').fill('摺紙鶴')
        await expect(dialog.getByText(pages.guideTitle)).toBeVisible()
        await context.close()
      })

      test('pages through a blog, dates its posts and keeps an alias working', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
        const page = await context.newPage()
        const problems = collectProblems(page)
        await page.goto(`${origin}${base}page/${pages.blog}`)

        const list = page.getByRole('region', { name: 'Posts' })
        await expect(list.getByRole('article')).toHaveCount(20)
        await expect(list.getByRole('article').first()).toContainText('Entry 22')
        await list.getByRole('link', { name: 'Older posts' }).click()
        await expect(page).toHaveURL(`${origin}${base}page/${pages.blog}?page=2`)
        await expect(list.getByRole('article')).toHaveCount(2)
        const reloaded = await page.reload()
        expect(reloaded.status()).toBe(200)
        await expect(list.getByRole('article').last()).toContainText('Entry 01')

        await list.getByRole('link', { name: 'Entry 01' }).click()
        await expect(page.getByText('Published Mar 1, 2025')).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'More posts' }).getByRole('link', { name: /Entry 02/ })).toBeVisible()

        const feed = await page.request.get(`${origin}${base}api/pages/${pages.blog}/feed.xml`)
        expect(feed.status()).toBe(200)
        expect(await feed.text()).toContain(`${origin}${base}page/${pages.posts[21]}`)

        await page.goto(`${origin}${base}${pages.alias}`)
        await expect(page).toHaveURL(`${origin}${base}page/${pages.posts[0]}`)
        expect(problems).toEqual([])
        await context.close()
      })

      test('offers no history or comments and switches themes', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
        const page = await context.newPage()
        await page.goto(`${origin}${base}page/${pages.guide}`)
        await expect(page.getByRole('heading', { level: 1, name: pages.guideTitle })).toBeVisible()
        await page.getByRole('button', { name: 'More actions' }).click()
        await expect(page.getByRole('button', { name: 'Print / Save as PDF' })).toBeVisible()
        await expect(page.getByText('History')).toHaveCount(0)
        await expect(page.locator('.comments, [aria-label="Comments"]')).toHaveCount(0)

        await page.getByRole('button', { name: 'Change theme' }).click()
        await page.getByRole('button', { name: 'Lamplight' }).click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'lamplight')
        await context.close()
      })
    })
  }
})
