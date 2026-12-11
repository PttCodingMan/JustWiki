import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { anonymous, asAdmin, mcp, newToken, newUser, uniqueName } from '../api.js'
import { bearer } from './core.js'
import { callTool, createPage } from './lib.js'

test.describe('API tokens', () => {
  test('a read token can read pages but not write', async () => {
    const admin = await asAdmin()
    const page = await createPage(admin, uniqueName('page'))
    const { token } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const client = await bearer(token)
    expect((await client.get(`/api/pages/${page.slug}`)).status()).toBe(200)
    expect((await client.post('/api/pages', { data: { title: 'x' } })).status()).toBe(403)
    await Promise.all([admin.dispose(), client.dispose()])
  })

  test('a token sent as the session cookie is rejected', async () => {
    const admin = await asAdmin()
    const { token } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const client = await anonymous({ Cookie: `token=${token}` })
    expect((await client.get('/api/auth/me')).status()).toBe(401)
    await Promise.all([admin.dispose(), client.dispose()])
  })

  test('a revoked token is rejected', async () => {
    const admin = await asAdmin()
    const { id, token } = await newToken(admin, { scope: 'read', expires_in_days: 1 })
    const client = await bearer(token)
    expect((await client.get('/api/auth/me')).status()).toBe(200)
    expect([200, 204]).toContain((await admin.delete(`/api/auth/tokens/${id}`)).status())
    expect((await client.get('/api/auth/me')).status()).toBe(401)
    await Promise.all([admin.dispose(), client.dispose()])
  })

  test('token creation rejects unknown fields', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const res = await user.ctx.post('/api/auth/tokens', { data: { name: 'x', scopes: ['read'] } })
    expect(res.status()).toBe(422)
    await Promise.all([admin.dispose(), user.ctx.dispose()])
  })

  // token 被偷時不能拿來關掉或換掉 MFA
  test('an API token cannot manage MFA', async () => {
    const admin = await asAdmin()
    const user = await newUser(admin)
    const { token } = await newToken(user.ctx)
    const client = await anonymous({ Authorization: `Bearer ${token}` })
    expect((await client.post('/api/auth/mfa/setup')).status()).toBe(403)
    await Promise.all([admin.dispose(), user.ctx.dispose(), client.dispose()])
  })
})

test.describe('MCP', () => {
  test('MCP refuses a request without a token', async () => {
    const client = await anonymous()
    const res = await client.post('/mcp', {
      headers: { Accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    expect(res.status()).toBe(401)
    await client.dispose()
  })

  test('with a write token MCP initializes, lists tools and finds a page by search', async () => {
    const admin = await asAdmin()
    const word = `w${randomBytes(5).toString('hex')}`
    const page = await createPage(admin, uniqueName('page'), word)
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })

    const init = await mcp(token, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })
    expect(init.status).toBe(200)
    expect(init.result).toBeDefined()
    const list = await mcp(token, 'tools/list')
    expect(list.result.tools.map((t) => t.name)).toContain('search_pages')

    await expect.poll(async () => (await callTool(token, 'search_pages', { query: word })).raw).toContain(page.slug)
    await admin.dispose()
  })
})
