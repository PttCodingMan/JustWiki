import { test, expect, request } from '@playwright/test'
import { anonymous, asAdmin, newToken, uniqueName } from '../api.js'
import { STORAGE_STATE } from '../../playwright.config.js'
import { baseURL, createPage } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('security headers', () => {
  const targets = [
    ['the SPA shell', (anon) => anon.get('/')],
    ['API JSON', () => admin.get('/api/pages/tree')],
    ['an API 404', () => admin.get('/api/pages/noSuchPg9')],
    ['a static asset', (anon) => anon.get('/favicon.svg')],
  ]
  for (const [label, fetchIt] of targets) {
    test(`are sent on ${label}`, async () => {
      const anon = await anonymous()
      const h = (await fetchIt(anon)).headers()
      expect(h['x-content-type-options']).toBe('nosniff')
      expect(h['referrer-policy']).toBeTruthy()
      expect(h['permissions-policy'] || '').toContain('camera=()')
      await anon.dispose()
    })
  }

  test('the SPA shell forbids framing', async () => {
    const anon = await anonymous()
    expect((await anon.get('/')).headers()['x-frame-options']).toBe('DENY')
    await anon.dispose()
  })
})

test.describe('CSRF guard', () => {
  test('cookie requests from a foreign Origin are rejected', async () => {
    const page = await createPage(admin, uniqueName('csrf'))
    const foreign = await request.newContext({ baseURL: baseURL(), storageState: STORAGE_STATE, extraHTTPHeaders: { Origin: 'https://evil.example' } })
    expect((await foreign.post('/api/pages', { data: { title: 'csrf' } })).status()).toBe(403)
    expect((await foreign.put(`/api/pages/${page.slug}`, { data: { content_md: 'x' } })).status()).toBe(403)
    await foreign.dispose()
  })

  test('a cookie POST with no Origin or Referer is rejected', async () => {
    const bare = await request.newContext({ baseURL: baseURL(), storageState: STORAGE_STATE })
    expect((await bare.post('/api/pages', { data: { title: 'csrf' } })).status()).toBe(403)
    await bare.dispose()
  })

  test('a bearer-token POST needs no Origin', async () => {
    const { token } = await newToken(admin, { scope: 'write', expires_in_days: 1 })
    const bearer = await request.newContext({ baseURL: baseURL(), storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { Authorization: `Bearer ${token}` } })
    expect((await bearer.post('/api/pages', { data: { title: uniqueName('bearer') } })).status()).toBe(201)
    await bearer.dispose()
  })
})
