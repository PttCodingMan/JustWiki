import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { mcpTool, newToken, newUser, uniqueName } from '../api.js'
import { STORAGE_STATE } from '../../playwright.config.js'

// 1x1 透明 PNG
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export async function createPage(ctx, title, contentMd = '', extra = {}) {
  const res = await ctx.post('/api/pages', { data: { title, content_md: contentMd, ...extra } })
  expect(res.status(), await res.text()).toBe(201)
  return res.json()
}

export async function getPage(ctx, slug) {
  const res = await ctx.get(`/api/pages/${slug}`)
  expect(res.status(), await res.text()).toBe(200)
  return res.json()
}

export async function uploadMedia(ctx, name, buffer, mimeType) {
  const res = await ctx.post('/api/media/upload', { multipart: { file: { name, mimeType, buffer } } })
  expect(res.status(), await res.text()).toBe(201)
  return res.json()
}

export async function hideFromOthers(admin, slug) {
  const me = await (await admin.get('/api/auth/me')).json()
  const res = await admin.put(`/api/pages/${slug}/acl`, { data: { rows: [{ principal_type: 'user', principal_id: me.id, permission: 'manage' }] } })
  expect(res.status(), await res.text()).toBe(200)
  return me
}

export function* walkTree(nodes, parent = null) {
  for (const n of nodes) {
    yield [n, parent]
    yield* walkTree(n.children || [], n)
  }
}

// MCP 工具呼叫：工具錯誤放在 result.isError，不是 JSON-RPC error
export async function callTool(token, name, args = {}) {
  const res = await mcpTool(token, name, args)
  const result = res.result || {}
  return { isError: !!result.isError, out: result.structuredContent || {}, result, raw: JSON.stringify(res) }
}

// 測試實例的 admin cookie，給 Node fetch 用（APIRequestContext 會等整個回應讀完，串流永遠不會結束）
export function adminCookieHeader() {
  const { cookies } = JSON.parse(readFileSync(STORAGE_STATE, 'utf8'))
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ')
}

export const baseURL = () => test.info().project.use.baseURL

// MCP 權限情境：admin 的讀寫／唯讀 token、編輯者的 token、限定子樹 root 的 token，
// root 底下的 a、b，root 外的 outside，只有 admin 看得到的 hidden
export async function mcpWorld(admin) {
  const editor = await newUser(admin, 'editor')
  const root = await createPage(admin, uniqueName('mcp root'), 'root page')
  const a = await createPage(admin, uniqueName('mcp a'), 'First version\n\nShared line\n', { parent_id: root.id })
  const b = await createPage(admin, uniqueName('mcp b'), 'Child B', { parent_id: root.id })
  const outside = await createPage(admin, uniqueName('mcp outside'), 'outside')
  const hidden = await createPage(admin, uniqueName('mcp hidden'), 'hidden secret')
  const me = await hideFromOthers(admin, hidden.slug)
  const token = async (ctx, data) => (await newToken(ctx, { expires_in_days: 1, ...data })).token
  return {
    adminId: me.id,
    editor,
    root, a, b, outside, hidden,
    write: await token(admin, { scope: 'write' }),
    read: await token(admin, { scope: 'read' }),
    editorWrite: await token(editor.ctx, { scope: 'write' }),
    limited: await token(admin, { scope: 'write', root_slug: root.slug }),
  }
}
