import { test, expect } from '@playwright/test'
import { asAdmin, newToken, newUser, uniqueName } from '../api.js'
import { bearer, editPage, toolNames, versionOf } from './core.js'
import { callTool, createPage } from './lib.js'

// #141：API token 可以限定在某個頁面子樹裡寫入；子樹外只剩讀取

// 一位 editor 和一組頁面：子樹（root 和底下的 inside）、子樹外的開放頁、只有 admin 能看的頁、editor 只能讀的頁
async function setup() {
  const admin = await asAdmin()
  const adminId = (await (await admin.get('/api/auth/me')).json()).id
  const editor = await newUser(admin)
  const root = await createPage(admin, uniqueName('agent-root'))
  const inside = await createPage(admin, uniqueName('agent-child'), '', { parent_id: root.id })
  const outside = await createPage(admin, uniqueName('outside'))
  const adminManages = { principal_type: 'user', principal_id: adminId, permission: 'manage' }
  const hidden = await createPage(admin, uniqueName('hidden'))
  await admin.put(`/api/pages/${hidden.slug}/acl`, { data: { rows: [adminManages] } })
  const readOnly = await createPage(admin, uniqueName('read-only'))
  await admin.put(`/api/pages/${readOnly.slug}/acl`, {
    data: { rows: [adminManages, { principal_type: 'user', principal_id: editor.id, permission: 'read' }] },
  })
  const dispose = () => Promise.all([admin.dispose(), editor.ctx.dispose()])
  return { admin, editor, root, inside, outside, hidden, readOnly, dispose }
}

async function limitedToken(ctx, rootSlug) {
  const res = await ctx.post('/api/auth/tokens', { data: { name: uniqueName('lim'), root_slug: rootSlug, expires_in_days: 1 } })
  expect(res.status(), await res.text()).toBe(201)
  return res.json()
}

test.describe('API tokens limited to a page subtree', () => {
  test('a root that does not exist and one you cannot read give the same 400; a root you can only read gives 403', async () => {
    const s = await setup()
    const missing = await s.editor.ctx.post('/api/auth/tokens', { data: { name: uniqueName('t'), root_slug: uniqueName('noSuch') } })
    const hidden = await s.editor.ctx.post('/api/auth/tokens', { data: { name: uniqueName('t'), root_slug: s.hidden.slug } })
    expect(missing.status()).toBe(400)
    expect(hidden.status()).toBe(400)
    expect(await hidden.json()).toEqual(await missing.json())
    const readOnly = await s.editor.ctx.post('/api/auth/tokens', { data: { name: uniqueName('t'), root_slug: s.readOnly.slug } })
    expect(readOnly.status()).toBe(403)
    await s.dispose()
  })

  test('the token list shows a limited token\'s root slug and title; a token without root has none', async () => {
    const s = await setup()
    const lim = await limitedToken(s.editor.ctx, s.root.slug)
    expect(lim.root_slug).toBe(s.root.slug)
    const listed = (await (await s.editor.ctx.get('/api/auth/tokens')).json()).find((t) => t.id === lim.id)
    expect(listed).toMatchObject({ root_slug: s.root.slug, root_title: s.root.title, root_page_id: s.root.id })
    const plain = await newToken(s.editor.ctx, { expires_in_days: 1 })
    expect(plain.root_page_id).toBeNull()
    expect(plain.root_slug).toBeNull()
    await s.dispose()
  })

  test('a limited token edits, tags and comments inside its subtree but only reads outside it', async () => {
    const s = await setup()
    const tc = await bearer((await limitedToken(s.editor.ctx, s.root.slug)).token)
    const tag = { name: uniqueName('t') }

    expect((await editPage(tc, s.inside.slug, { content_md: 'inside edit' }, s.admin)).status()).toBe(200)
    expect((await editPage(tc, s.root.slug, { content_md: 'root edit' }, s.admin)).status()).toBe(200)
    expect((await editPage(tc, s.outside.slug, { content_md: 'nope' }, s.admin)).status()).toBe(403)
    expect((await tc.get(`/api/pages/${s.outside.slug}`)).status()).toBe(200)
    expect((await tc.get(`/api/pages/${s.hidden.slug}`)).status()).toBe(404)
    expect((await tc.post(`/api/pages/${s.outside.slug}/tags`, { data: tag })).status()).toBe(403)
    expect([200, 201]).toContain((await tc.post(`/api/pages/${s.inside.slug}/tags`, { data: tag })).status())
    expect((await tc.post(`/api/pages/${s.outside.slug}/comments`, { data: { content: 'x' } })).status()).toBe(403)
    expect((await tc.post(`/api/pages/${s.inside.slug}/comments`, { data: { content: 'x' } })).status()).toBe(201)
    expect((await tc.delete(`/api/pages/${s.outside.slug}`)).status()).toBe(403)
    await Promise.all([s.dispose(), tc.dispose()])
  })

  test('a limited token creates and moves pages only within its subtree', async () => {
    const s = await setup()
    const tc = await bearer((await limitedToken(s.editor.ctx, s.root.slug)).token)
    expect((await tc.post('/api/pages', { data: { title: uniqueName('top') } })).status()).toBe(403)
    const created = await tc.post('/api/pages', { data: { title: uniqueName('sub'), parent_id: s.inside.id } })
    expect(created.status(), await created.text()).toBe(201)
    const sub = await created.json()
    expect((await tc.post('/api/pages', { data: { title: uniqueName('out-sub'), parent_id: s.outside.id } })).status()).toBe(403)

    const move = (slug, parentId) => tc.patch(`/api/pages/${slug}/move`, { data: { parent_id: parentId } })
    expect((await move(sub.slug, null)).status()).toBe(403)
    expect((await move(sub.slug, s.outside.id)).status()).toBe(403)
    expect((await move(sub.slug, s.root.id)).status()).toBe(200)
    expect((await move(s.outside.slug, s.root.id)).status()).toBe(403)
    await Promise.all([s.dispose(), tc.dispose()])
  })

  test('a limited token cannot create tokens, while an unlimited token of the same editor still edits outside', async () => {
    const s = await setup()
    const tc = await bearer((await limitedToken(s.editor.ctx, s.root.slug)).token)
    const plain = await bearer((await newToken(s.editor.ctx, { expires_in_days: 1 })).token)
    expect((await tc.post('/api/auth/tokens', { data: { name: 'x' } })).status()).toBe(403)
    expect((await editPage(plain, s.outside.slug, { content_md: 'plain edit' }, s.admin)).status()).toBe(200)
    await Promise.all([s.dispose(), tc.dispose(), plain.dispose()])
  })

  test('MCP tools follow the same limit', async () => {
    const s = await setup()
    const { token } = await limitedToken(s.editor.ctx, s.root.slug)
    const sub = await createPage(s.admin, uniqueName('sub'), '', { parent_id: s.inside.id })
    expect(await toolNames(token)).toContain('update_page')

    const refused = async (name, args) => expect((await callTool(token, name, args)).isError).toBe(true)
    const allowed = async (name, args) => {
      const { isError, raw } = await callTool(token, name, args)
      expect(isError, raw).toBe(false)
    }
    await refused('update_page', { slug: s.outside.slug, content_md: 'mcp', base_version: await versionOf(s.admin, s.outside.slug) })
    await allowed('update_page', { slug: s.inside.slug, content_md: 'mcp inside', base_version: await versionOf(s.admin, s.inside.slug) })
    await refused('create_page', { title: uniqueName('mcp-top') })
    await allowed('create_page', { title: uniqueName('mcp-sub'), parent_slug: s.root.slug })
    await refused('move_page', { slug: sub.slug, parent_slug: null })
    await refused('set_page_tags', { slug: s.outside.slug, tags: ['x'] })
    await allowed('read_page', { slug: s.outside.slug })
    await s.dispose()
  })

  test('an admin\'s limited token acts as an editor, keeping creator rights only inside the subtree', async () => {
    const s = await setup()
    const alim = await bearer((await limitedToken(s.admin, s.root.slug)).token)
    expect((await (await alim.get('/api/auth/me')).json()).role).toBe('editor')
    expect((await alim.get('/api/users')).status()).toBe(403)
    expect((await editPage(alim, s.outside.slug, { content_md: 'x' }, s.admin)).status()).toBe(403)
    // admin 建的開放頁，admin 是建立者；限定 token 以 editor 身分仍有建立者的 manage，但子樹外被壓到 read
    expect((await alim.put(`/api/pages/${s.outside.slug}/acl`, { data: { rows: [] } })).status()).toBe(403)
    expect((await alim.put(`/api/pages/${s.inside.slug}/acl`, { data: { rows: [] } })).status()).toBe(200)

    const adminPlain = await bearer((await newToken(s.admin, { scope: 'write', expires_in_days: 1 })).token)
    expect((await adminPlain.get('/api/users')).status()).toBe(200)
    await Promise.all([s.dispose(), alim.dispose(), adminPlain.dispose()])
  })

  test('the limit follows the root when it moves, and writes stop while the root is in the trash', async () => {
    const s = await setup()
    const tc = await bearer((await limitedToken(s.editor.ctx, s.root.slug)).token)
    const holder = await createPage(s.admin, uniqueName('holder'))
    expect((await s.admin.patch(`/api/pages/${s.root.slug}/move`, { data: { parent_id: holder.id } })).status()).toBe(200)
    expect((await editPage(tc, s.inside.slug, { content_md: 'after move' }, s.admin)).status()).toBe(200)
    expect((await editPage(tc, holder.slug, { content_md: 'x' }, s.admin)).status()).toBe(403)

    const insideVersion = await versionOf(s.admin, s.inside.slug)
    expect([200, 204]).toContain((await s.admin.delete(`/api/pages/${s.root.slug}`)).status())
    const trashed = await tc.put(`/api/pages/${s.inside.slug}`, { data: { content_md: 'trashed', base_version: insideVersion } })
    expect([403, 404]).toContain(trashed.status())
    expect((await s.admin.post(`/api/trash/${s.root.slug}/restore`)).status()).toBe(200)
    expect((await editPage(tc, s.inside.slug, { content_md: 'restored' }, s.admin)).status()).toBe(200)
    await Promise.all([s.dispose(), tc.dispose()])
  })

  test('purging the root revokes the limited token, listed as revoked with only the root id left; an unlimited token survives', async () => {
    const s = await setup()
    const lim = await limitedToken(s.editor.ctx, s.root.slug)
    const tc = await bearer(lim.token)
    const plain = await bearer((await newToken(s.editor.ctx, { expires_in_days: 1 })).token)

    expect([200, 204]).toContain((await s.admin.delete(`/api/pages/${s.root.slug}`)).status())
    expect((await s.admin.delete(`/api/trash/${s.root.slug}`)).status()).toBe(204)
    expect((await tc.get('/api/auth/me')).status()).toBe(401)
    const gone = (await (await s.editor.ctx.get('/api/auth/tokens')).json()).find((t) => t.id === lim.id)
    expect(gone.revoked_at).toBeTruthy()
    expect(gone).toMatchObject({ root_page_id: s.root.id, root_slug: null })
    expect((await plain.get('/api/auth/me')).status()).toBe(200)
    await Promise.all([s.dispose(), tc.dispose(), plain.dispose()])
  })
})
