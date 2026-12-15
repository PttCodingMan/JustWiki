// Read-only stand-in for the backend on a static site (the published public
// pages, or the demo). backend/app/static_site/snapshot.py stores every read
// endpoint the guest UI calls as `<base>static-api/<path>.json` holding
// `{ status, data }`; this axios adapter serves those files instead of making
// network calls to an API.
//
// - GET → the snapshot for that path (query params are ignored), 404 if none.
// - /search → filtered client-side over `_search.json`.
// - Anything else → 403, so write paths fail like a viewer's would.
import { AxiosError } from 'axios'
import { BASE } from './staticSite'

const DATA_ROOT = `${BASE}static-api/`
// Seeded content links media as `/api/media/<file>`. On a project site the
// files live under the base path, so rewrite those links in every response.
const MEDIA_FROM = '/api/media/'
const MEDIA_TO = `${BASE}api/media/`

const cache = new Map()

function rewriteMedia(value) {
  if (MEDIA_FROM === MEDIA_TO) return value
  if (typeof value === 'string') return value.split(MEDIA_FROM).join(MEDIA_TO)
  if (Array.isArray(value)) return value.map(rewriteMedia)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteMedia(v)]))
  }
  return value
}

async function loadJson(file) {
  if (!cache.has(file)) {
    cache.set(
      file,
      fetch(DATA_ROOT + file).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    )
  }
  return cache.get(file)
}

function pathToFile(path) {
  // Mirror out_path() in backend/app/static_site/snapshot.py: one percent-encoded
  // segment per path component. Encoding the decoded segment twice keeps
  // `%` itself safe for static hosting.
  const segments = path.replace(/^\/+|\/+$/g, '').split('/').map((s) => {
    let decoded = s
    try { decoded = decodeURIComponent(s) } catch { /* keep raw */ }
    return encodeURIComponent(encodeURIComponent(decoded))
  })
  return `${segments.join('/')}.json`
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Same shape as routers/search.make_snippet: text around the first hit,
// HTML-escaped, matches wrapped in <mark>.
function makeSnippet(text, words, maxLen = 200) {
  const lower = text.toLowerCase()
  let pos = -1
  for (const w of words) {
    const i = lower.indexOf(w)
    if (i !== -1 && (pos === -1 || i < pos)) pos = i
  }
  const start = Math.max(0, pos - 50)
  const end = Math.min(text.length, start + maxLen)
  let snippet = escapeHtml(text.slice(start, end))
  for (const w of words) {
    snippet = snippet.replace(new RegExp(escapeRegExp(escapeHtml(w)), 'gi'), (m) => `<mark>${m}</mark>`)
  }
  return (start > 0 ? '...' : '') + snippet + (end < text.length ? '...' : '')
}

async function search(params = {}) {
  const pages = (await loadJson('_search.json')) || []
  const words = String(params.q || '').toLowerCase().split(/\s+/).filter(Boolean)
  const page = Number(params.page) || 1
  const perPage = Number(params.per_page) || 20
  if (!words.length) return { results: [], total: 0, page, per_page: perPage }

  const hits = pages.filter((p) => {
    if (params.tag && !p.tags.includes(params.tag)) return false
    const hay = `${p.title}\n${p.content_md}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
  const results = hits.slice((page - 1) * perPage, page * perPage).map((p) => ({
    id: p.id,
    slug: p.slug,
    title: p.title,
    snippet: makeSnippet(p.content_md || '', words),
    updated_at: p.updated_at,
    view_count: p.view_count,
  }))
  return { results, total: hits.length, page, per_page: perPage }
}

const POSTS_PATH = /^\/pages\/([^/]+)\/posts$/

// 靜態網站存的是部落格的全部文章（app/static_site/snapshot.py）；分頁和篩選照
// services/blog.list_posts 的規則在這裡做：標籤和年份的統計永遠是全部文章的
function pagePosts(all, params) {
  const page = Math.max(1, Number(params.page) || 1)
  const perPage = Number(params.per_page) || all.per_page
  const chosen = all.posts.filter((p) => (
    (!params.tag || p.tags.includes(params.tag))
    && (!params.year || p.published_at.startsWith(String(params.year).padStart(4, '0')))
  ))
  return {
    ...all,
    posts: chosen.slice((page - 1) * perPage, page * perPage),
    total: chosen.length,
    page,
    per_page: perPage,
  }
}

function respond(config, status, data) {
  const response = { data, status, statusText: String(status), headers: {}, config, request: {} }
  if (status >= 200 && status < 300) return response
  throw new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
    config,
    {},
    response,
  )
}

export async function staticAdapter(config) {
  const method = (config.method || 'get').toLowerCase()
  const [path, query] = (config.url || '').split('?')
  const params = { ...Object.fromEntries(new URLSearchParams(query || '')), ...(config.params || {}) }

  if (method !== 'get') {
    return respond(config, 403, { detail: 'This is a read-only static site.' })
  }
  if (path === '/search') {
    return respond(config, 200, rewriteMedia(await search(params)))
  }
  const snap = await loadJson(pathToFile(path))
  if (!snap) return respond(config, 404, { detail: 'Not found' })
  if (POSTS_PATH.test(path) && snap.status === 200) {
    return respond(config, 200, rewriteMedia(pagePosts(snap.data, params)))
  }
  return respond(config, snap.status, rewriteMedia(snap.data))
}
