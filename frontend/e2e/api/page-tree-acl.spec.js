import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { createPage, hideFromOthers, walkTree } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

const treeOf = async (ctx) => {
  const res = await ctx.get('/api/pages/tree')
  expect(res.headers()['content-type']).toMatch(/^application\/json/)
  return new Map([...walkTree(await res.json())].map(([n, parent]) => [n.slug, { node: n, parent }]))
}

test.describe('page tree', () => {
  test('children nest under their parent in sort order', async () => {
    const a = await createPage(admin, uniqueName('tree-a'))
    const b1 = await createPage(admin, uniqueName('tree-b1'), '', { parent_id: a.id })
    const b2 = await createPage(admin, uniqueName('tree-b2'), '', { parent_id: a.id })
    const c1 = await createPage(admin, uniqueName('tree-c1'), '', { parent_id: b1.id })
    await admin.patch(`/api/pages/${b2.slug}/move`, { data: { parent_id: a.id, sort_order: 0 } })
    await admin.patch(`/api/pages/${b1.slug}/move`, { data: { parent_id: a.id, sort_order: 1 } })

    const tree = await treeOf(admin)
    expect(tree.get(a.slug).node.children.map((n) => n.slug)).toEqual([b2.slug, b1.slug])
    expect(tree.get(c1.slug).parent.slug).toBe(b1.slug)
  })

  test('a readable child of a hidden parent becomes a root and keeps its own children', async () => {
    const editor = await newUser(admin, 'editor')
    const a = await createPage(admin, uniqueName('tree-a'))
    const b1 = await createPage(admin, uniqueName('tree-b1'), '', { parent_id: a.id })
    const b2 = await createPage(admin, uniqueName('tree-b2'), '', { parent_id: a.id })
    const c1 = await createPage(admin, uniqueName('tree-c1'), '', { parent_id: b1.id })
    const group = await (await admin.post('/api/groups', { data: { name: uniqueName('grp') } })).json()
    await admin.post(`/api/groups/${group.id}/members`, { data: { user_id: editor.id } })
    const me = await hideFromOthers(admin, a.slug)
    await admin.put(`/api/pages/${b1.slug}/acl`, { data: { rows: [
      { principal_type: 'user', principal_id: me.id, permission: 'manage' },
      { principal_type: 'group', principal_id: group.id, permission: 'read' },
    ] } })

    const tree = await treeOf(editor.ctx)
    expect(tree.has(a.slug)).toBe(false)
    expect(tree.has(b2.slug)).toBe(false)
    expect(tree.get(b1.slug)?.parent).toBeNull()
    expect(tree.get(c1.slug)?.parent?.slug).toBe(b1.slug)
    await editor.ctx.dispose()
  })
})
