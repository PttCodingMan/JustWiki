import { test, expect } from '@playwright/test'
import { asAdmin } from '../api.js'
import { callTool, mcpWorld } from './lib.js'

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

test.describe('MCP comments', () => {
  // 一則開頭留言、一則回覆、回覆的回覆（被拒或掛回同一串）、一則 REST 的行內留言
  async function thread() {
    const first = await callTool(w.write, 'add_comment', { slug: w.a.slug, content: `MCP comment @${w.editor.username}` })
    expect(first.isError, first.raw).toBe(false)
    expect(first.out).toMatchObject({ content: `MCP comment @${w.editor.username}`, parent_id: null, resolved: false })
    const reply = await callTool(w.editorWrite, 'add_comment', { slug: w.a.slug, content: 'reply', parent_id: first.out.id })
    expect(reply.isError, reply.raw).toBe(false)
    expect(reply.out).toMatchObject({ parent_id: first.out.id, author: w.editor.username })
    const nested = await callTool(w.editorWrite, 'add_comment', { slug: w.a.slug, content: 'nested', parent_id: reply.out.id })
    expect(nested.isError || nested.out.parent_id === first.out.id, nested.raw).toBe(true)
    const inline = await admin.post(`/api/pages/${w.a.slug}/comments`, { data: { content: 'inline', anchor: { quote: 'Shared line', prefix: '', suffix: '' } } })
    expect(inline.status()).toBe(201)
    return { first: first.out, reply: reply.out, total: nested.isError ? 3 : 4 }
  }

  test('add_comment starts threads and replies, refused without write access to the page', async () => {
    await thread()
    expect((await callTool(w.read, 'add_comment', { slug: w.a.slug, content: 'x' })).isError).toBe(true)
    expect((await callTool(w.limited, 'add_comment', { slug: w.outside.slug, content: 'x' })).isError).toBe(true)
    expect((await callTool(w.editorWrite, 'add_comment', { slug: w.hidden.slug, content: 'x' })).isError).toBe(true)
    expect((await callTool(w.write, 'add_comment', { slug: w.a.slug, content: 'x', parent_id: 999999999 })).isError).toBe(true)
  })

  test('list_comments pages oldest first, matches REST and returns inline quotes', async () => {
    const { first, total } = await thread()
    const all = await callTool(w.read, 'list_comments', { slug: w.a.slug })
    expect(all.isError, all.raw).toBe(false)
    expect(all.out.total).toBe(total)
    expect(all.out.comments[0].id).toBe(first.id)
    expect(all.out.comments.some((c) => c.quote === 'Shared line')).toBe(true)
    expect((await (await admin.get(`/api/pages/${w.a.slug}/comments`)).json()).total).toBe(total)

    const second = await callTool(w.read, 'list_comments', { slug: w.a.slug, page: 2, per_page: 2 })
    expect(second.out.comments).toHaveLength(total - 2)
    expect(second.out.total).toBe(total)
    expect((await callTool(w.read, 'list_comments', { slug: w.a.slug, per_page: 500 })).isError).toBe(true)
  })

  test('an @mention in an MCP comment notifies the user', async () => {
    await thread()
    const { items } = await (await w.editor.ctx.get('/api/notifications')).json()
    expect(items.some((n) => n.page_slug === w.a.slug)).toBe(true)
  })

  test('resolve_comment resolves and reopens a thread, only on its first comment', async () => {
    const { first, reply } = await thread()
    const resolved = await callTool(w.editorWrite, 'resolve_comment', { slug: w.a.slug, comment_id: first.id })
    expect(resolved.isError, resolved.raw).toBe(false)
    expect(resolved.out).toMatchObject({ resolved: true, resolved_by: w.editor.username })
    const listed = await callTool(w.read, 'list_comments', { slug: w.a.slug })
    expect(listed.out.comments.find((c) => c.id === first.id).resolved).toBe(true)

    const reopened = await callTool(w.write, 'resolve_comment', { slug: w.a.slug, comment_id: first.id, resolved: false })
    expect(reopened.isError, reopened.raw).toBe(false)
    expect(reopened.out.resolved).toBe(false)
    expect((await callTool(w.read, 'resolve_comment', { slug: w.a.slug, comment_id: first.id })).isError).toBe(true)
    expect((await callTool(w.write, 'resolve_comment', { slug: w.b.slug, comment_id: first.id })).isError).toBe(true)
    expect((await callTool(w.write, 'resolve_comment', { slug: w.a.slug, comment_id: reply.id })).isError).toBe(true)
  })
})

test.describe('MCP periodic reviews', () => {
  async function reviews() {
    expect((await admin.put(`/api/pages/${w.a.slug}/review`, { data: { interval_days: 1 } })).status()).toBe(200)
    expect((await admin.put(`/api/pages/${w.b.slug}/review`, { data: { interval_days: 3650, owner_id: w.editor.id } })).status()).toBe(200)
    await admin.put(`/api/pages/${w.hidden.slug}/review`, { data: { interval_days: 1 } })
  }
  const dueSlugs = async (token, args = {}) => {
    const call = await callTool(token, 'list_due_reviews', args)
    expect(call.isError, call.raw).toBe(false)
    return Object.fromEntries(call.out.pages.map((p) => [p.slug, p]))
  }

  test('list_due_reviews lists pages due soon that the caller can read', async () => {
    await reviews()
    const due = await dueSlugs(w.read)
    expect(due[w.a.slug]?.status).toBe('due_soon')
    expect(due).not.toHaveProperty(w.b.slug)
    expect(await dueSlugs(w.editorWrite)).not.toHaveProperty(w.hidden.slug)
    expect(await dueSlugs(w.editorWrite, { mine: true })).not.toHaveProperty(w.a.slug)
  })

  test('verify_page starts a new review cycle and records the reviewer', async () => {
    await reviews()
    const verified = await callTool(w.editorWrite, 'verify_page', { slug: w.a.slug })
    expect(verified.isError, verified.raw).toBe(false)
    expect(['due_soon', 'ok']).toContain(verified.out.status)
    expect(verified.out.days_left).toBe(1)
    const rows = (await (await admin.get('/api/reviews')).json()).items.filter((x) => x.slug === w.a.slug)
    expect(rows[0]?.reviewed_by).toBe(w.editor.id)

    expect((await callTool(w.read, 'verify_page', { slug: w.a.slug })).isError).toBe(true)
    expect((await callTool(w.write, 'verify_page', { slug: w.outside.slug })).isError).toBe(true)
    expect((await callTool(w.limited, 'verify_page', { slug: w.hidden.slug })).isError).toBe(true)
  })
})
