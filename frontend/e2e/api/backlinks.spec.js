import { test, expect } from '@playwright/test'
import { asAdmin, uniqueName } from '../api.js'
import { editPage } from './core.js'
import { createPage } from './lib.js'

// #130：Markdown 連結到 /page/<slug> 也算反向連結，和 [[wiki 連結]] 一樣

// 測試實例沒設 PUBLIC_BASE_URL，站台網址是預設的 http://localhost:8000，同站的絕對網址以它為準
const SITE = 'http://localhost:8000'

const backlinkSlugs = async (admin, slug) => (await (await admin.get(`/api/pages/${slug}/backlinks`)).json()).map((b) => b.slug)

test.describe('Markdown links as backlinks', () => {
  test('relative and absolute same-site page links count; image and code links do not', async () => {
    const admin = await asAdmin()
    const target = await createPage(admin, uniqueName('target'))
    const relative = await createPage(admin, uniqueName('rel'), `see [it](/page/${target.slug}#sec)`)
    const absolute = await createPage(admin, uniqueName('abs'), `see [it](${SITE}/page/${target.slug}/versions?x=1)`)
    const skipped = await createPage(admin, uniqueName('skipped'), `![img](/page/${target.slug})\n\n\`\`\`\n[code](/page/${target.slug})\n\`\`\`\n\n\`[inline](/page/${target.slug})\``)

    const slugs = await backlinkSlugs(admin, target.slug)
    expect(slugs).toContain(relative.slug)
    expect(slugs).toContain(absolute.slug)
    expect(slugs).not.toContain(skipped.slug)
    await admin.dispose()
  })

  test('the link graph includes the Markdown link edge', async () => {
    const admin = await asAdmin()
    const target = await createPage(admin, uniqueName('target'))
    const source = await createPage(admin, uniqueName('rel'), `see [it](/page/${target.slug})`)
    const graph = await (await admin.get('/api/pages/graph')).json()
    expect(graph.links).toContainEqual({ source: source.id, target: target.id, type: 'wikilink' })
    await admin.dispose()
  })

  test('removing the Markdown link drops the backlink', async () => {
    const admin = await asAdmin()
    const target = await createPage(admin, uniqueName('target'))
    const source = await createPage(admin, uniqueName('rel'), `see [it](/page/${target.slug})`)
    expect(await backlinkSlugs(admin, target.slug)).toContain(source.slug)
    await editPage(admin, source.slug, { content_md: 'no links now' })
    expect(await backlinkSlugs(admin, target.slug)).not.toContain(source.slug)
    await admin.dispose()
  })
})
