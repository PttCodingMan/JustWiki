import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'

test.describe('site settings', () => {
  test('the authenticator issuer follows the site name', async () => {
    const admin = await asAdmin()
    const siteName = uniqueName('Wiki')
    const user = await newUser(admin)
    try {
      expect((await admin.put('/api/settings', { data: { site_name: siteName } })).status()).toBe(200)
      const { otpauth_uri: uri } = await (await user.ctx.post('/api/auth/mfa/setup')).json()
      expect(new URL(uri).searchParams.get('issuer')).toBe(siteName)
    } finally {
      expect((await admin.put('/api/settings', { data: { site_name: '' } })).status()).toBe(200)
      await Promise.all([admin.dispose(), user.ctx.dispose()])
    }
  })

  test('a home page setting naming no live page is rejected', async () => {
    const admin = await asAdmin()
    const before = (await (await admin.get('/api/settings')).json()).home_page_slug
    try {
      const res = await admin.put('/api/settings', { data: { home_page_slug: uniqueName('noSuchPg') } })
      expect(res.status()).toBe(422)
      expect((await (await admin.get('/api/settings')).json()).home_page_slug).toBe(before)
    } finally {
      await admin.put('/api/settings', { data: { home_page_slug: before } })
      await admin.dispose()
    }
  })
})
