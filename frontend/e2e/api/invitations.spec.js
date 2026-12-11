import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { anonymous, asAdmin, login, newUser, uniqueName } from '../api.js'
import { createPage } from './lib.js'

const tokenOf = (setupPath) => setupPath.split('#token=')[1]

// 邀請信箱 e2e.john.<hex>@example.com，帳號名取信箱 @ 前面那段，中間有點
async function invite(admin) {
  const tag = randomBytes(4).toString('hex')
  const res = await admin.post('/api/users/invite', { data: { email: `e2e.john.${tag}@example.com`, role: 'editor' } })
  expect(res.status(), await res.text()).toBe(201)
  return { tag, expectedUsername: `e2e.john.${tag}`, ...(await res.json()) }
}

async function invitedUser(admin) {
  const invitation = await invite(admin)
  const password = `John-${randomBytes(8).toString('hex')}`
  const anon = await anonymous()
  const res = await anon.post('/api/auth/setup-password', { data: { token: tokenOf(invitation.setup_path), password } })
  expect(res.status(), await res.text()).toBe(200)
  await anon.dispose()
  return { ...invitation, ctx: await login(invitation.username, password) }
}

const notificationTitles = async (ctx) => (await (await ctx.get('/api/notifications')).json()).items.map((n) => n.page_title)

test.describe('invitations and setup links', () => {
  test('an invitation derives a dotted username and a one-time setup link that a newer link revokes', async () => {
    const admin = await asAdmin()
    const invitation = await invite(admin)
    expect(invitation.username).toBe(invitation.expectedUsername)
    expect(invitation.setup_path).toMatch(/^\/setup-password#token=/)

    const fresh = await admin.post(`/api/users/${invitation.id}/setup-link`)
    expect(fresh.status()).toBe(200)
    const newToken = tokenOf((await fresh.json()).setup_path)
    const password = `John-${randomBytes(8).toString('hex')}`
    const anon = await anonymous()
    expect((await anon.post('/api/auth/setup-password', { data: { token: tokenOf(invitation.setup_path), password } })).status()).toBe(400)
    const set = await anon.post('/api/auth/setup-password', { data: { token: newToken, password } })
    expect(set.status(), await set.text()).toBe(200)
    expect((await set.json()).username).toBe(invitation.username)
    expect((await anon.post('/api/auth/setup-password', { data: { token: newToken, password: `${password}x` } })).status()).toBe(400)

    const john = await login(invitation.username, password)
    expect((await john.get('/api/auth/me')).status()).toBe(200)
    expect((await admin.post(`/api/users/${invitation.id}/setup-link`)).status()).toBe(400)
    await Promise.all([admin.dispose(), anon.dispose(), john.dispose()])
  })
})

test.describe('@mentions', () => {
  test('mentioning a dotted username notifies that user', async () => {
    const admin = await asAdmin()
    const john = await invitedUser(admin)
    const title = uniqueName('mention')
    await createPage(admin, title, `Ping @${john.username}.`)
    await expect.poll(() => notificationTitles(john.ctx)).toContain(title)
    await Promise.all([admin.dispose(), john.ctx.dispose()])
  })

  test('a deactivated user is not notified of a mention', async () => {
    const admin = await asAdmin()
    const editor = await newUser(admin)
    const deactivate = await admin.put(`/api/users/${editor.id}`, { data: { is_active: false } })
    expect(deactivate.status(), await deactivate.text()).toBe(200)
    const missed = uniqueName('inactive')
    await createPage(admin, missed, `Ping @${editor.username}`)
    expect((await admin.put(`/api/users/${editor.id}`, { data: { is_active: true } })).status()).toBe(200)

    // 通知可能是背景送出的：等重新啟用後的提及送到，才能確定停用時那一則確實沒送
    const later = uniqueName('active')
    await createPage(admin, later, `Ping @${editor.username}`)
    const ctx = await login(editor.username, editor.password)
    await expect.poll(() => notificationTitles(ctx)).toContain(later)
    expect(await notificationTitles(ctx)).not.toContain(missed)
    await Promise.all([admin.dispose(), editor.ctx.dispose(), ctx.dispose()])
  })

  test('mention autocomplete offers a dotted username', async () => {
    const admin = await asAdmin()
    const john = await invitedUser(admin)
    const page = await createPage(admin, uniqueName('autocomplete'))
    const res = await admin.get('/api/users/mentionable', { params: { page_slug: page.slug, q: `john.${john.tag}` } })
    expect(res.status()).toBe(200)
    expect(await res.text()).toContain(john.username)
    await Promise.all([admin.dispose(), john.ctx.dispose()])
  })
})
