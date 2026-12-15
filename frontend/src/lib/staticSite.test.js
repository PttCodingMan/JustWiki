import { describe, it, expect, vi, afterEach } from 'vitest'

async function load(base) {
  vi.resetModules()
  document.head.querySelector('meta[name="justwiki-static"]')?.remove()
  if (base !== undefined) {
    const meta = document.createElement('meta')
    meta.name = 'justwiki-static'
    meta.content = base
    document.head.append(meta)
  }
  return import('./staticSite')
}

describe('staticSite', () => {
  afterEach(() => document.head.querySelector('meta[name="justwiki-static"]')?.remove())

  it('is off on a wiki served by its own backend', async () => {
    const site = await load()
    expect(site.IS_STATIC).toBe(false)
    expect(site.BASE).toBe('/')
    expect(site.withBase('/page/abc')).toBe('/page/abc')
  })

  it('reads the path a static site is served under from its entry page', async () => {
    const site = await load('/notes/')
    expect(site.IS_STATIC).toBe(true)
    expect(site.BASE).toBe('/notes/')
  })

  it('puts site-relative links under that path and takes them back out', async () => {
    const site = await load('/notes/')
    expect(site.withBase('/page/abc#steps')).toBe('/notes/page/abc#steps')
    expect(site.withoutBase('/notes/page/abc#steps')).toBe('/page/abc#steps')
    expect(site.withoutBase('/page/abc')).toBe('/page/abc')
  })

  it('does not add the site path twice', async () => {
    // staticApi.js 已經把內容裡的 /api/media/ 改成站台路徑底下的網址
    const site = await load('/notes/')
    expect(site.withBase('/notes/api/media/report.pdf')).toBe('/notes/api/media/report.pdf')
  })

  it('leaves other links alone', async () => {
    const site = await load('/notes/')
    for (const href of ['https://example.com/page/a', '//cdn.example.com/x', '#top', 'mailto:a@b.c', 'relative']) {
      expect(site.withBase(href)).toBe(href)
    }
  })
})
