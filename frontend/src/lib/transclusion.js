// ![[page]] embeds: fetch the page and render it into its .transclusion-content
// box. Shared by the viewer and the editor so both show the same thing.
import DOMPurify from 'dompurify'
import api from '../api/client'
import { loadKatexFor, renderMarkdown } from './markdown'

// Single DOMPurify config shared between the top-level sanitize and the
// transclusion sanitize. Previously the transclusion path used the default
// config, which stripped our custom data-* attributes (data-mermaid,
// data-transclude) so transcluded Mermaid diagrams silently failed to render.
//
// We explicitly list the attributes we emit rather than enabling
// ALLOW_DATA_ATTR: true, which would let any future feature reading
// user-controlled data-* attributes become an XSS sink. Dangerous
// container tags that could smuggle active content are forbidden.
const MARKDOWN_SANITIZE_CONFIG = {
  ADD_TAGS: ['div', 'input', 'svg', 'path', 'line', 'circle', 'polygon'],
  ADD_ATTR: [
    'data-mermaid',
    'data-transclude',
    'data-mindmap',
    'data-mindmap-layout',
    'checked',
    'disabled',
    'type',
    'viewBox',
    'fill',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'd',
    'points',
  ],
  FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'noscript'],
}

export function sanitizeMarkdownHtml(dirty) {
  return DOMPurify.sanitize(dirty, MARKDOWN_SANITIZE_CONFIG)
}

// Cap how deep ![[transclusion]] chains can recurse. Five levels is a soft
// ceiling — beyond that an include chain is almost certainly accidental, and
// the cap keeps a runaway loop from generating an unbounded tree even if the
// per-path visited check is somehow defeated.
const MAX_TRANSCLUSION_DEPTH = 5

/**
 * Load every [data-transclude] in `root` not claimed yet.
 *   1. Mark each claimed (data-transclude-loaded) so a re-run doesn't fetch
 *      it again; a slug used in two places still loads both times.
 *   2. Refuse to recurse if the slug is already on the current path
 *      (per-path `visited`, so two siblings can include the same page), or
 *      if `depth` has reached the cap.
 *   3. After injecting the page body, call `onFilled(el)`, recurse into the
 *      new subtree, then `afterChildren(el)` for the renderers that work on
 *      the finished subtree (Mermaid).
 */
export async function loadTransclusions(root, { depth = 0, visited = new Set(), onFilled, afterChildren } = {}) {
  if (!root) return
  const elements = root.querySelectorAll('[data-transclude]:not([data-transclude-loaded])')
  if (elements.length === 0) return

  await Promise.all(Array.from(elements).map(async (el) => {
    el.setAttribute('data-transclude-loaded', '1')
    const slug = el.dataset.transclude

    if (visited.has(slug)) {
      el.innerHTML = '<em class="text-text-secondary">(circular transclusion)</em>'
      return
    }
    if (depth >= MAX_TRANSCLUSION_DEPTH) {
      el.innerHTML = '<em class="text-text-secondary">(max transclusion depth reached)</em>'
      return
    }

    try {
      // Encode: the slug is author-controlled, and an unencoded `../backup`
      // would make every viewer's browser call another API endpoint.
      const res = await api.get(`/pages/${encodeURIComponent(slug)}`)
      // KaTeX 載入失敗時照樣顯示內容，數學式退回原始 TeX
      await loadKatexFor(res.data.content_md).catch(() => {})
      el.innerHTML = sanitizeMarkdownHtml(renderMarkdown(res.data.content_md || '', { docId: slug }))
      onFilled?.(el)
      const nextVisited = new Set(visited).add(slug)
      await loadTransclusions(el, { depth: depth + 1, visited: nextVisited, onFilled, afterChildren })
      await afterChildren?.(el)
    } catch (err) {
      const status = err?.response?.status
      if (status === 404) {
        el.innerHTML = '<em class="text-text-tertiary">Page not found</em>'
      } else if (status === 403) {
        el.innerHTML = '<em class="text-text-secondary">(no access)</em>'
      } else {
        el.innerHTML = '<em class="text-text-tertiary">Failed to load transclusion</em>'
      }
    }
  }))
}
