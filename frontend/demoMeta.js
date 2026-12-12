const TITLE = 'JustWiki: Tech docs can be warm, too'
const DESCRIPTION =
  'Tech docs can be warm, too. JustWiki is a lightweight, self-hosted wiki for small teams. Markdown-first, and all your data is one SQLite file plus a media folder — no external database.'
const SHELL_TITLE = '<title>JustWiki</title>'

function escapeAttr(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

function siteRootOf(siteUrl) {
  if (!siteUrl) {
    throw new Error('DEMO_SITE_URL is required for the demo build: canonical and og:url need the absolute site URL')
  }
  return new URL(siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`).href
}

export function injectDemoMeta(html, siteUrl) {
  const root = siteRootOf(siteUrl)
  if (!html.includes(SHELL_TITLE)) {
    throw new Error(`index.html no longer contains ${SHELL_TITLE}; update demoMeta.js`)
  }
  const tags = [
    `<title>${TITLE}</title>`,
    `<meta name="description" content="${escapeAttr(DESCRIPTION)}" />`,
    `<link rel="canonical" href="${escapeAttr(root)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeAttr(TITLE)}" />`,
    `<meta property="og:description" content="${escapeAttr(DESCRIPTION)}" />`,
    `<meta property="og:url" content="${escapeAttr(root)}" />`,
    `<meta property="og:image" content="${escapeAttr(new URL('logo.png', root).href)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ]
  return html.replace(SHELL_TITLE, tags.join('\n    '))
}

// 只在 demo 建置時使用：Docker image 的 index.html 會給每個自架站共用，寫死專案介紹與 canonical 會讓 Google 把它們當成 demo 的重複頁面。
export function demoMeta(siteUrl) {
  return {
    name: 'justwiki-demo-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return injectDemoMeta(html, siteUrl)
    },
  }
}
