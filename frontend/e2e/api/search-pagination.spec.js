import { test, expect } from '@playwright/test'
import { asAdmin, newUser, uniqueName } from '../api.js'
import { createPage, hideFromOthers } from './lib.js'

let admin
test.beforeEach(async () => { admin = await asAdmin() })
test.afterEach(async () => { await admin.dispose() })

test.describe('search paging and visibility', () => {
  test('results page through every match once, and readers only count what they can read', async () => {
    const word = uniqueName('srch').replace('-', '')
    const made = await Promise.all(Array.from({ length: 23 }, (_, i) => createPage(admin, uniqueName(`search ${i}`), `Text ${word} number ${i}`)))
    const hidden = await createPage(admin, uniqueName('search hidden'), `Text ${word} hidden`)
    await hideFromOthers(admin, hidden.slug)
    const all = [...made, hidden].map((p) => p.slug).sort()

    const seen = []
    const sizes = []
    for (const page of [1, 2, 3]) {
      const j = await (await admin.get('/api/search', { params: { q: word, page, per_page: 10 } })).json()
      expect(j.total).toBe(24)
      sizes.push(j.results.length)
      seen.push(...j.results.map((r) => r.slug))
    }
    expect(sizes).toEqual([10, 10, 4])
    expect(seen.sort()).toEqual(all)

    const past = await (await admin.get('/api/search', { params: { q: word, page: 9, per_page: 10 } })).json()
    expect(past).toMatchObject({ results: [], total: 24 })

    const editor = await newUser(admin, 'editor')
    const j = await (await editor.ctx.get('/api/search', { params: { q: word, per_page: 100 } })).json()
    expect(j.total).toBe(23)
    expect(j.results.map((r) => r.slug)).not.toContain(hidden.slug)
    expect(j.results.filter((r) => !(r.snippet || '').includes(word))).toEqual([])
    await editor.ctx.dispose()
  })

  test('searching by an unused tag finds nothing', async () => {
    const res = await admin.get('/api/search', { params: { tag: uniqueName('none') } })
    expect(res.status()).toBe(200)
    expect((await res.json()).total).toBe(0)
  })
})
