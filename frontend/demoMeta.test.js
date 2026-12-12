import { describe, it, expect } from 'vitest'
import indexHtml from './index.html?raw'
import { injectDemoMeta } from './demoMeta.js'

function parse(html) {
  return new DOMParser().parseFromString(html, 'text/html')
}

function metaContent(doc, selector) {
  return doc.querySelector(selector)?.getAttribute('content')
}

describe('injectDemoMeta', () => {
  it('describes the project in the head with absolute URLs under the site root', () => {
    const doc = parse(injectDemoMeta(indexHtml, 'https://codingman.cc/JustWiki'))

    expect(doc.title).toBe('JustWiki: Tech docs can be warm, too')
    expect(doc.querySelectorAll('title')).toHaveLength(1)
    expect(metaContent(doc, 'meta[name="description"]')).toMatch(/^Tech docs can be warm, too\. JustWiki is a lightweight, self-hosted wiki for small teams\./)
    expect(doc.querySelector('link[rel="canonical"]').getAttribute('href')).toBe('https://codingman.cc/JustWiki/')
    expect(metaContent(doc, 'meta[property="og:type"]')).toBe('website')
    expect(metaContent(doc, 'meta[property="og:title"]')).toBe(doc.title)
    expect(metaContent(doc, 'meta[property="og:description"]')).toBe(metaContent(doc, 'meta[name="description"]'))
    expect(metaContent(doc, 'meta[property="og:url"]')).toBe('https://codingman.cc/JustWiki/')
    expect(metaContent(doc, 'meta[property="og:image"]')).toBe('https://codingman.cc/JustWiki/logo.png')
    expect(metaContent(doc, 'meta[name="twitter:card"]')).toBe('summary_large_image')
  })

  it('uses a site served from a domain root as is', () => {
    const doc = parse(injectDemoMeta(indexHtml, 'https://justwiki.cc/'))

    expect(doc.querySelector('link[rel="canonical"]').getAttribute('href')).toBe('https://justwiki.cc/')
    expect(metaContent(doc, 'meta[property="og:image"]')).toBe('https://justwiki.cc/logo.png')
  })

  it('refuses to build without an absolute site URL', () => {
    expect(() => injectDemoMeta(indexHtml, undefined)).toThrow(/DEMO_SITE_URL/)
    expect(() => injectDemoMeta(indexHtml, '/JustWiki')).toThrow()
  })
})
