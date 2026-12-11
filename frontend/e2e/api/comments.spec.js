import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { listenEvents } from './core.js'
import { createPage } from './lib.js'

test.describe('comments', () => {
  test('another reader watching the page gets a live "changed" event when a comment is posted', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'), 'body')

    const stream = await listenEvents(reader.ctx, `/api/pages/${page.slug}/comments/events`)
    try {
      await expect.poll(() => stream.events).toContain('ready')
      const res = await admin.post(`/api/pages/${page.slug}/comments`, { data: { content: uniqueName('comment') } })
      expect(res.status()).toBe(201)
      await expect.poll(() => stream.events).toContain('changed')
    } finally {
      await stream.close()
    }
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })

  test('comments can be replied to, anchored to a quote, edited, resolved and listed', async () => {
    const admin = await asAdmin()
    const reader = await newUser(admin)
    const page = await createPage(admin, uniqueName('page'), ':::info\n提示區塊\n:::\n')
    const base = `/api/pages/${page.slug}/comments`

    const first = await admin.post(base, { data: { content: '留言' } })
    expect(first.status()).toBe(201)
    const { id } = await first.json()
    const reply = await reader.ctx.post(base, { data: { content: '回覆', parent_id: id } })
    expect(reply.status(), await reply.text()).toBe(201)
    const anchored = await reader.ctx.post(base, { data: { content: '選取段落留言', anchor: { quote: '提示區塊', prefix: '', suffix: '' } } })
    expect(anchored.status(), await anchored.text()).toBe(201)

    expect((await admin.put(`${base}/${id}`, { data: { content: '改過的留言' } })).status()).toBe(200)
    expect([200, 204]).toContain((await admin.post(`${base}/${id}/resolve`)).status())

    const list = await admin.get(base)
    expect(list.status()).toBe(200)
    const body = await list.json()
    expect(body.total).toBe(3)
    expect(JSON.stringify(body)).toContain('改過的留言')
    await Promise.all([admin.dispose(), reader.ctx.dispose()])
  })
})
