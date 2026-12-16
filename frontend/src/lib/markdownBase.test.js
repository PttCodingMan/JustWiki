import { describe, it, expect, vi } from 'vitest'
import { renderMarkdown } from './markdown'

// 靜態網站放在 /notes/ 底下時，站內連結要帶著這個路徑
vi.mock('./staticSite', () => ({
  BASE: '/notes/',
  withBase: (href) => (/^\/(?!\/)/.test(href) ? `/notes${href}` : href),
}))

describe('links on a static site under a sub-path', () => {
  it('puts wikilinks and transclusion headers under the site path', () => {
    expect(renderMarkdown('[[abc|Plan]]')).toContain('<a href="/notes/page/abc" class="wikilink">Plan</a>')
    expect(renderMarkdown('![[abc]]')).toContain('<a href="/notes/page/abc" class="wikilink transclusion-link">')
  })

  it('puts site-relative Markdown links and mentions under the site path', () => {
    expect(renderMarkdown('[Plan](/page/abc#steps)')).toContain('href="/notes/page/abc#steps"')
    expect(renderMarkdown('hi @alice')).toContain('href="/notes/u/alice"')
  })

  it('leaves links to other sites and anchors alone', () => {
    expect(renderMarkdown('[x](https://example.com/page/a)')).toContain('href="https://example.com/page/a"')
    expect(renderMarkdown('[x](#top)')).toContain('href="#top"')
  })
})
