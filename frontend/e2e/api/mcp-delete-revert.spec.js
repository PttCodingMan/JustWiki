import { test, expect } from '@playwright/test'
import { asAdmin, mcp, uniqueName } from '../api.js'
import { callTool, createPage, getPage, mcpWorld } from './lib.js'

let admin
let w
test.beforeEach(async () => {
  admin = await asAdmin()
  w = await mcpWorld(admin)
})
test.afterEach(async () => {
  await w.editor.ctx.dispose()
  await admin.dispose()
})

const leaksHidden = (call) => call.raw.includes(w.hidden.title) || call.raw.includes('hidden secret')

test.describe('MCP tool list', () => {
  test('lists the delete, revert, diff, tag, comment, review and media tools with the right hints', async () => {
    const { tools } = (await mcp(w.write, 'tools/list')).result
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
    const added = ['delete_page', 'revert_page', 'diff_page_versions', 'list_tags', 'list_comments', 'add_comment',
      'resolve_comment', 'list_due_reviews', 'verify_page', 'upload_media', 'read_media']
    expect(added.filter((n) => !byName[n])).toEqual([])
    expect(byName.delete_page.annotations?.destructiveHint).toBe(true)
    for (const n of ['diff_page_versions', 'list_tags', 'list_comments', 'list_due_reviews', 'read_media']) {
      expect(byName[n].annotations?.readOnlyHint, n).toBe(true)
    }
  })
})

test.describe('MCP version diff and revert', () => {
  async function twoVersions() {
    const update = await callTool(w.write, 'update_page', { slug: w.a.slug, content_md: 'Second version\n\nShared line\n', base_version: 1 })
    expect(update.isError, update.raw).toBe(false)
    expect(update.out.version).toBe(2)
  }

  test('diff_page_versions compares versions in either direction, up to the current one', async () => {
    await twoVersions()
    const forward = await callTool(w.read, 'diff_page_versions', { slug: w.a.slug, from_version: 1, to_version: 2 })
    expect(forward.isError, forward.raw).toBe(false)
    expect(forward.out.diff).toContain('-First version')
    expect(forward.out.diff).toContain('+Second version')
    expect(forward.out.diff).toContain('Shared line')
    expect(forward.out.to_version).toBe(2)

    const back = await callTool(w.write, 'diff_page_versions', { slug: w.a.slug, from_version: 2, to_version: 1 })
    expect(back.out.diff).toContain('-Second version')
    expect(back.out.diff).toContain('+First version')
    expect((await callTool(w.write, 'diff_page_versions', { slug: w.a.slug, from_version: 1, to_version: 9 })).isError).toBe(true)

    const rest = await admin.get(`/api/pages/${w.a.slug}/diff`, { params: { v1: 1, v2: 2 } })
    expect(rest.status()).toBe(200)
    expect(await rest.text()).toContain('+Second version')

    const hidden = await callTool(w.editorWrite, 'diff_page_versions', { slug: w.hidden.slug, from_version: 1, to_version: 1 })
    expect(hidden.isError).toBe(true)
    expect(leaksHidden(hidden), hidden.raw).toBe(false)
  })

  test('revert_page needs a current base_version, a write token and the subtree', async () => {
    await twoVersions()
    expect((await callTool(w.write, 'revert_page', { slug: w.a.slug, version: 1, base_version: 1 })).isError).toBe(true)
    expect((await getPage(admin, w.a.slug)).content_md).toMatch(/^Second version/)
    expect((await callTool(w.read, 'revert_page', { slug: w.a.slug, version: 1, base_version: 2 })).isError).toBe(true)
    expect((await callTool(w.limited, 'revert_page', { slug: w.outside.slug, version: 1, base_version: 1 })).isError).toBe(true)

    const reverted = await callTool(w.write, 'revert_page', { slug: w.a.slug, version: 1, base_version: 2 })
    expect(reverted.isError, reverted.raw).toBe(false)
    expect(reverted.out.version).toBe(3)
    expect((await getPage(admin, w.a.slug)).content_md).toMatch(/^First version/)

    const versions = await callTool(w.write, 'list_page_versions', { slug: w.a.slug })
    expect(versions.out.versions.map((v) => v.version)).toEqual(expect.arrayContaining([1, 2]))
    const second = await callTool(w.write, 'read_page_version', { slug: w.a.slug, version: 2 })
    expect(second.out.content_md).toMatch(/^Second version/)
    expect((await callTool(w.write, 'revert_page', { slug: w.a.slug, version: 99, base_version: 3 })).isError).toBe(true)
  })
})

test.describe('MCP tag list', () => {
  test('list_tags counts pages per tag, leaving out pages the caller cannot read', async () => {
    const [shared, onlyA, secret] = [uniqueName('shared'), uniqueName('a'), uniqueName('secret')]
    await callTool(w.write, 'set_page_tags', { slug: w.a.slug, tags: [shared, onlyA] })
    await callTool(w.write, 'set_page_tags', { slug: w.b.slug, tags: [shared] })
    await callTool(w.write, 'set_page_tags', { slug: w.hidden.slug, tags: [secret, shared] })

    const counts = async (token) => {
      const call = await callTool(token, 'list_tags')
      expect(call.isError, call.raw).toBe(false)
      return Object.fromEntries(call.out.tags.map((t) => [t.name, t.page_count]))
    }
    expect(await counts(w.read)).toMatchObject({ [shared]: 3, [onlyA]: 1, [secret]: 1 })
    const editorCounts = await counts(w.editorWrite)
    expect(editorCounts[shared]).toBe(2)
    expect(editorCounts).not.toHaveProperty(secret)
  })
})

test.describe('MCP delete_page', () => {
  test('an editor deletes only their own pages, never with a read or out-of-subtree token', async () => {
    const own = await createPage(w.editor.ctx, uniqueName('ed own'), 'x')
    expect((await callTool(w.editorWrite, 'delete_page', { slug: w.b.slug })).isError).toBe(true)
    expect((await admin.get(`/api/pages/${w.b.slug}`)).status()).toBe(200)
    expect((await callTool(w.read, 'delete_page', { slug: own.slug })).isError).toBe(true)
    expect((await callTool(w.limited, 'delete_page', { slug: w.outside.slug })).isError).toBe(true)
    expect((await admin.get(`/api/pages/${w.outside.slug}`)).status()).toBe(200)

    const deleted = await callTool(w.editorWrite, 'delete_page', { slug: own.slug })
    expect(deleted.isError, deleted.raw).toBe(false)
    expect(deleted.out.slug).toBe(own.slug)
    expect((await w.editor.ctx.get(`/api/pages/${own.slug}`)).status()).toBe(404)
    expect(await (await admin.get('/api/trash')).text()).toContain(own.slug)
    expect((await callTool(w.write, 'read_page', { slug: own.slug })).isError).toBe(true)

    const hidden = await callTool(w.editorWrite, 'delete_page', { slug: w.hidden.slug })
    expect(hidden.isError).toBe(true)
    expect(leaksHidden(hidden), hidden.raw).toBe(false)
  })

  test('deleting a page sends its subpages to the trash and restoring brings them back', async () => {
    const res = await callTool(w.write, 'delete_page', { slug: w.root.slug })
    expect(res.isError, res.raw).toBe(false)
    expect(res.out.slug).toBe(w.root.slug)
    expect((await admin.get(`/api/pages/${w.a.slug}`)).status()).toBe(404)
    expect(await (await admin.get('/api/trash')).text()).toContain(w.root.slug)
    expect((await admin.post(`/api/trash/${w.root.slug}/restore`)).status()).toBe(200)
    expect((await admin.get(`/api/pages/${w.a.slug}`)).status()).toBe(200)
  })
})
