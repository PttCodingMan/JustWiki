import { test, expect } from '@playwright/test'
import { anonymous, asAdmin, uniqueName } from '../api.js'
import { createPage } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('Draw.io is gone', () => {
  for (const [method, path] of [['GET', '/api/diagrams'], ['POST', '/api/diagrams'], ['GET', '/api/diagrams/1'], ['GET', '/api/diagrams/1/svg']]) {
    test(`${method} ${path} no longer exists`, async () => {
      const res = await admin.fetch(path, { method, data: method === 'POST' ? { name: 'x', xml_data: '<mxfile/>' } : undefined })
      expect([404, 405]).toContain(res.status())
    })
  }

  test('the CSP no longer allows frames from diagrams.net and still forbids framing the site', async () => {
    const anon = await anonymous()
    const csp = (await anon.get('/')).headers()['content-security-policy'] || ''
    expect(csp).not.toContain('frame-src')
    expect(csp).not.toContain('diagrams.net')
    expect(csp).toContain("frame-ancestors 'none'")
    await anon.dispose()
  })

  test('a page with old ::drawio text saves, exports and renders publicly without a diagram', async () => {
    const page = await createPage(admin, uniqueName('drawio'), `Before\n\n::drawio[1]\n\nAfter ${uniqueName('dw')}`, { is_public: true })
    const html = await (await admin.get(`/api/export/page/${page.slug}`)).text()
    expect(html).not.toContain('diagrams.net')
    expect(html.toLowerCase()).not.toContain('<iframe')
    const anon = await anonymous()
    const pub = await anon.get(`/api/public/pages/${page.slug}`)
    expect(pub.status()).toBe(200)
    expect(await pub.text()).not.toContain('<svg')
    await anon.dispose()
  })
})
