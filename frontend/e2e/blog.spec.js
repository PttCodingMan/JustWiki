import { expect } from '@playwright/test'
import { uniqueName } from './api.js'
import { postJson, saveEditor, test } from './ui/lib.js'

// 部落格：標成部落格的頁面列出底下的文章，文章頁有發布日期和前後篇

const origin = () => ({ Origin: test.info().project.use.baseURL })

async function api(page, method, url, data) {
  const res = await page.request.fetch(url, { method, headers: origin(), data })
  if (!res.ok()) throw new Error(`${method} ${url} failed: ${res.status()} ${await res.text()}`)
  return res.status() === 204 ? null : res.json()
}

async function makeBlog(page) {
  const blog = await postJson(page, '/api/pages', { title: uniqueName('Field notes'), content_md: 'Notes from the workshop.\n', is_blog: true })
  const posts = []
  for (const [title, date, tags] of [
    ['Lantern repairs', '2025-11-03T09:00:00', ['workshop']],
    ['Spring inventory', '2025-03-21T09:00:00', []],
    ['First entry', '2024-12-30T09:00:00', ['workshop', 'notes']],
  ]) {
    const post = await postJson(page, '/api/pages', { title, content_md: `${title} body.\n`, parent_id: blog.id, published_at: date })
    for (const name of tags) await api(page, 'POST', `/api/pages/${post.slug}/tags`, { name })
    posts.push(post)
  }
  return { blog, posts }
}

test.describe('blog', () => {
  test('lists its posts by year, filters by tag and leads to each post', async ({ page }) => {
    const { blog, posts } = await makeBlog(page)
    await page.goto(`/page/${blog.slug}`)

    const list = page.getByRole('region', { name: 'Posts' })
    await expect(list.getByRole('heading', { level: 2 })).toHaveText(['2025', '2024'])
    await expect(list.getByRole('article')).toHaveCount(3)
    await expect(list.getByRole('article').first()).toContainText('Lantern repairs')
    // 側欄只有部落格，文章不在頁面樹裡
    await expect(page.getByRole('complementary').getByText('Lantern repairs')).toHaveCount(0)

    await page.getByRole('navigation', { name: 'Archive' }).getByRole('link', { name: /notes/ }).click()
    await expect(page).toHaveURL(/\?tag=notes$/)
    await expect(list.getByRole('article')).toHaveCount(1)

    await list.getByRole('link', { name: 'First entry' }).click()
    await expect(page).toHaveURL(`/page/${posts[2].slug}`)
    await expect(page.getByText('Published Dec 30, 2024')).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'More posts' })
    await expect(nav.getByRole('link', { name: /Spring inventory/ })).toBeVisible()
    await expect(nav.getByText('Previous post')).toHaveCount(0)
  })

  test('turns a page into a blog and dates a post in the editor', async ({ page }) => {
    const notes = await postJson(page, '/api/pages', { title: uniqueName('Journal'), content_md: 'Entries.\n' })
    const post = await postJson(page, '/api/pages', { title: 'Only entry', content_md: 'text\n', parent_id: notes.id })
    await page.goto(`/page/${notes.slug}`)
    await page.getByTitle('More actions').filter({ visible: true }).click()
    await page.getByRole('button', { name: 'Make it a blog' }).filter({ visible: true }).click()
    await expect(page.getByRole('region', { name: 'Posts' }).getByRole('article')).toHaveCount(1)

    await page.goto(`/page/${post.slug}/edit`)
    await page.getByLabel('Publish date').fill('2023-04-05T06:07')
    await saveEditor(page)
    await expect(page.getByText('Published Apr 5, 2023')).toBeVisible()
  })

  test('an alias opens its page', async ({ page }) => {
    const target = await postJson(page, '/api/pages', { title: uniqueName('Folding'), content_md: 'cranes\n' })
    const alias = `/${uniqueName('how-to-fold')}`
    await page.goto(`/page/${target.slug}`)
    await page.getByTitle('More actions').filter({ visible: true }).click()
    await page.getByRole('button', { name: 'Other addresses' }).filter({ visible: true }).click()
    const dialog = page.getByRole('dialog', { name: /Other addresses of/ })
    await dialog.getByRole('textbox', { name: 'Address' }).fill(alias)
    await dialog.getByRole('button', { name: 'Add address' }).click()
    await expect(dialog.getByText(alias)).toBeVisible()
    await dialog.getByRole('button', { name: 'Done' }).click()

    await page.goto(alias)
    await expect(page).toHaveURL(`/page/${target.slug}`)
  })
})
