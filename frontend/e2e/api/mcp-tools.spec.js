import { test, expect } from '@playwright/test'
import { asAdmin, newToken, uniqueName } from '../api.js'
import { toolNames } from './core.js'
import { callTool, createPage } from './lib.js'

// #140：MCP 的檢查、標籤、搬移、版本工具

async function lintTree(admin) {
  const root = await createPage(admin, uniqueName('lint-root'), '')
  const a = await createPage(admin, uniqueName('lint-a'), '', { parent_id: root.id })
  const missing = uniqueName('noSuch')
  const b = await createPage(admin, uniqueName('lint-b'), `連到 [[${a.slug}]] 和 [[${missing}]]`, { parent_id: root.id })
  return { root, a, b, missing }
}

test.describe('MCP tools', () => {
  test('lists the lint, tag, move and version tools', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const names = await toolNames(token)
    for (const name of ['find_orphan_pages', 'find_broken_links', 'set_page_tags', 'move_page', 'list_page_versions', 'read_page_version']) {
      expect(names).toContain(name)
    }
    await admin.dispose()
  })

  test('find_broken_links reports the missing target and not the live link', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const { root, a, b, missing } = await lintTree(admin)
    const { isError, out, raw } = await callTool(token, 'find_broken_links', { under: root.slug })
    expect(isError, raw).toBe(false)
    expect(out.links).toContainEqual(expect.objectContaining({ source_slug: b.slug, target_slug: missing }))
    expect(out.links.map((l) => l.target_slug)).not.toContain(a.slug)
    await admin.dispose()
  })

  test('find_orphan_pages lists only the page nothing links to', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const { root, a, b } = await lintTree(admin)
    const { isError, out, raw } = await callTool(token, 'find_orphan_pages', { under: root.slug })
    expect(isError, raw).toBe(false)
    const orphans = out.pages.map((p) => p.slug)
    expect(orphans).toContain(b.slug)
    expect(orphans).not.toContain(a.slug)
    expect(orphans).not.toContain(root.slug)
    await admin.dispose()
  })

  test('set_page_tags replaces the tags, [] clears them, and a read token is refused', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const { token: readToken } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const page = await createPage(admin, uniqueName('page'))
    const tags = [uniqueName('x'), uniqueName('y')].sort()
    const tagNames = async () => (await (await admin.get(`/api/pages/${page.slug}/tags`)).json()).map((t) => t.name ?? t).sort()

    const set = await callTool(token, 'set_page_tags', { slug: page.slug, tags })
    expect(set.isError, set.raw).toBe(false)
    expect(await tagNames()).toEqual(tags)
    const cleared = await callTool(token, 'set_page_tags', { slug: page.slug, tags: [] })
    expect(cleared.isError, cleared.raw).toBe(false)
    expect(await tagNames()).toEqual([])
    expect((await callTool(readToken, 'set_page_tags', { slug: page.slug, tags: ['z'] })).isError).toBe(true)
    expect(await tagNames()).toEqual([])
    await admin.dispose()
  })

  test('move_page re-parents a page, and a read token is refused', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const { token: readToken } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const { root, a, b } = await lintTree(admin)
    const childSlugs = async (slug) => (await (await admin.get(`/api/pages/${slug}/children`)).json()).map((p) => p.slug)

    const moved = await callTool(token, 'move_page', { slug: b.slug, parent_slug: a.slug })
    expect(moved.isError, moved.raw).toBe(false)
    expect(await childSlugs(a.slug)).toContain(b.slug)
    expect((await callTool(readToken, 'move_page', { slug: b.slug, parent_slug: root.slug })).isError).toBe(true)
    expect(await childSlugs(a.slug)).toContain(b.slug)
    await admin.dispose()
  })

  test('list_page_versions shows the earlier version and read_page_version returns it, even with a read token', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const { token: readToken } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const page = await createPage(admin, uniqueName('page'), '')

    const updated = await callTool(token, 'update_page', { slug: page.slug, content_md: `第二版 ${page.slug}`, base_version: 1 })
    expect(updated.isError, updated.raw).toBe(false)
    const versions = await callTool(token, 'list_page_versions', { slug: page.slug })
    expect(versions.isError, versions.raw).toBe(false)
    expect(versions.out).toMatchObject({ total: 1, current_version: 2 })
    expect(versions.out.versions[0].version).toBe(1)

    const old = await callTool(readToken, 'read_page_version', { slug: page.slug, version: 1 })
    expect(old.isError, old.raw).toBe(false)
    expect(old.out).toMatchObject({ content_md: '', version: 1 })
    expect((await callTool(token, 'read_page_version', { slug: page.slug, version: 99 })).isError).toBe(true)
    await admin.dispose()
  })
})
