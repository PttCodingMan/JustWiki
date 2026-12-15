/**
 * Deterministic markdown → tree parser for ```mindmap blocks.
 *
 * The layout + SVG rendering lives in `mindmapLayout.js` and `MindmapView`;
 * this module's only job is to turn markdown prose into a nested
 * `{ text, image, children }` tree, choosing between the heading strategy and
 * the bullet-list fallback, clamping level jumps, and sanitizing node text.
 *
 * Image support: a heading or bullet may include a markdown image
 * (`![alt](/api/media/...)`). The first image whose src points at the wiki's
 * own media endpoint becomes the node's thumbnail; cross-origin and `data:` /
 * `javascript:` URLs are rejected and the rest of the line is kept as text.
 */
import MarkdownIt from 'markdown-it'
import { BASE } from './staticSite'

const MAX_BULLET_DEPTH = 4
// Root label when the outline has no single `#` heading to use as its root.
const DEFAULT_ROOT_TEXT = 'Mindmap'
// Long labels wrap into a taller node box (see mindmapLayout.wrapText); this
// cap is only a runaway guard for pathological paragraphs.
const MAX_NODE_TEXT = 200

// Node labels render inside an SVG <text> element, so there is no HTML/Mermaid
// grammar to escape. We still normalize a few characters for visual cleanliness:
// paired CJK quotes and typographic brackets usually belong in prose, not in a
// mindmap node. Left untouched: parentheses, ASCII brackets, braces, commas,
// and anything else a reader might legitimately want in a node label.
const SANITIZE_STRIP_CHARS = /[「」『』]/g

// Only same-origin uploaded media is allowed as a node thumbnail. This is a
// strict allowlist: any scheme (`http:`, `data:`, `javascript:`) or
// protocol-relative URL is rejected so the SVG <image href> can never reach
// out cross-origin or trigger a script handler. The wiki's upload endpoint
// returns paths of the shape `/api/media/{filename}` (see routers/media.py).
// The static demo serves media under its base path (lib/demoApi.js).
const SAFE_IMG_PREFIX = `${BASE}api/media/`

export class MindmapParseError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MindmapParseError'
  }
}

const md = new MarkdownIt({ html: false, linkify: false })

function safeImageSrc(src) {
  if (typeof src !== 'string') return null
  const trimmed = src.trim()
  if (!trimmed.startsWith(SAFE_IMG_PREFIX)) return null
  // Reject embedded whitespace / control chars that could confuse downstream
  // URL handling. Media filenames are slugified so this is conservative.
  if (/[\s"'<>]/.test(trimmed)) return null
  return trimmed
}

function inlineParts(inlineToken) {
  if (!inlineToken || !Array.isArray(inlineToken.children)) {
    return { text: '', image: null }
  }
  let text = ''
  let image = null
  for (const child of inlineToken.children) {
    if (child.type === 'text' || child.type === 'code_inline') {
      text += child.content
    } else if (child.type === 'softbreak' || child.type === 'hardbreak') {
      text += ' '
    } else if (child.type === 'image' && image === null) {
      const attrs = Array.isArray(child.attrs) ? child.attrs : []
      const srcAttr = attrs.find((a) => a[0] === 'src')
      const safeSrc = safeImageSrc(srcAttr ? srcAttr[1] : '')
      if (safeSrc) {
        // markdown-it stores the alt attr as an empty placeholder and writes
        // the actual alt text into `child.content` (the source between the `[`
        // and `]`). Prefer that.
        const alt = child.content || ''
        image = { src: safeSrc, alt: String(alt) }
      }
    }
  }
  return { text, image }
}

export function sanitize(text) {
  let out = String(text).replace(/\s+/g, ' ').replace(SANITIZE_STRIP_CHARS, '').trim()
  if (out.length > MAX_NODE_TEXT) out = `${out.slice(0, MAX_NODE_TEXT - 1)}…`
  return out
}

function collectHeadings(tokens) {
  const out = []
  // Authors using Milkdown almost always insert images on their own line
  // (the editor wraps pasted/uploaded images in a fresh paragraph). Attach
  // those paragraph images to the most recently emitted heading when that
  // heading hasn't already captured an inline image — this keeps the natural
  // "## Section\n![pic](...)" layout working without forcing inline syntax.
  let lastHeading = null
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'heading_open') {
      const level = Number(t.tag.slice(1))
      const inline = tokens[i + 1]
      const { text: rawText, image } = inlineParts(inline)
      const text = sanitize(rawText)
      if (text || image) {
        const entry = { level, text, image }
        out.push(entry)
        lastHeading = entry
      } else {
        lastHeading = null
      }
    } else if (
      t.type === 'paragraph_open' &&
      lastHeading &&
      !lastHeading.image
    ) {
      const inline = tokens[i + 1]
      if (inline && inline.type === 'inline') {
        const { image } = inlineParts(inline)
        if (image) lastHeading.image = image
      }
    }
  }
  return out
}

function collectBullets(tokens) {
  const out = []
  let depth = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'bullet_list_open') depth += 1
    else if (t.type === 'bullet_list_close') depth -= 1
    else if (t.type === 'list_item_open') {
      for (let j = i + 1; j < tokens.length; j++) {
        const inner = tokens[j]
        if (inner.type === 'inline') {
          const { text: rawText, image } = inlineParts(inner)
          const text = sanitize(rawText)
          if (text || image) out.push({ depth, text, image })
          break
        }
        if (inner.type === 'list_item_close') break
      }
    }
  }
  return out
}

/**
 * Given items with a `level` field (higher = deeper), return a list of
 * `{ text, image, level, parent }` entries with each item's parent index
 * resolved via a stack. Level jumps are clamped so no child is more than one
 * level deeper than the running top-of-stack (prevents phantom intermediate
 * levels when authors skip from H2 to H4).
 */
function buildLinearTree(items) {
  if (items.length === 0) return []
  const minLevel = Math.min(...items.map((i) => i.level))
  const tree = []
  const stack = [] // entries: { index, level }
  for (const item of items) {
    const normalized = item.level - minLevel
    const lvl = stack.length === 0 ? 0 : Math.min(normalized, stack[stack.length - 1].level + 1)
    while (stack.length > 0 && stack[stack.length - 1].level >= lvl) stack.pop()
    const parentIndex = stack.length === 0 ? null : stack[stack.length - 1].index
    const index = tree.length
    tree.push({
      text: item.text,
      image: item.image || null,
      level: lvl,
      parent: parentIndex,
    })
    stack.push({ index, level: lvl })
  }
  return tree
}

/**
 * Attach a list of `{text, image, level, parent}` nodes as descendants of a
 * synthetic root, producing the nested `{ text, image, children }` shape the
 * layout walker expects.
 */
function attachToRoot(rootInfo, nodes) {
  const root = { text: rootInfo.text, image: rootInfo.image, children: [] }
  const refs = nodes.map((n) => ({
    text: n.text,
    image: n.image || null,
    children: [],
  }))
  for (let i = 0; i < nodes.length; i++) {
    const parent = nodes[i].parent == null ? root : refs[nodes[i].parent]
    parent.children.push(refs[i])
  }
  return root
}

function buildFromHeadings(headings) {
  if (headings.length === 0) return null
  let rootInfo, rest
  const h1s = headings.filter((h) => h.level === 1)
  if (h1s.length === 1 && headings[0].level === 1) {
    rootInfo = { text: h1s[0].text, image: h1s[0].image || null }
    rest = headings.slice(1)
  } else {
    rootInfo = { text: DEFAULT_ROOT_TEXT, image: null }
    rest = headings
  }
  if (rest.length === 0) return null
  return attachToRoot(rootInfo, buildLinearTree(rest))
}

function buildFromBullets(bullets, rootTitle, rootImage) {
  if (bullets.length === 0) return null
  const capped = bullets.filter((b) => b.depth <= MAX_BULLET_DEPTH)
  if (capped.length === 0) return null
  const rootText = rootTitle || DEFAULT_ROOT_TEXT
  const items = capped.map((b) => ({
    level: b.depth,
    text: b.text,
    image: b.image || null,
  }))
  return attachToRoot({ text: rootText, image: rootImage || null }, buildLinearTree(items))
}

/**
 * Parse markdown into a nested mindmap tree. Returns
 * `{ text, image, children }`; throws `MindmapParseError` when the document
 * has no heading or bullet structure to map onto a tree. Every node carries
 * `image` (either `{ src, alt }` or `null`) so consumers can branch without
 * defensive checks.
 */
export function renderMindmap(content) {
  const tokens = md.parse(content || '', {})
  const headings = collectHeadings(tokens)
  const fromHeadings = buildFromHeadings(headings)
  if (fromHeadings) return fromHeadings

  const onlyH1 = headings.length === 1 && headings[0].level === 1
  const fallbackTitle = onlyH1 ? headings[0].text : ''
  const fallbackImage = onlyH1 ? headings[0].image || null : null
  const bullets = collectBullets(tokens)
  const fromBullets = buildFromBullets(bullets, fallbackTitle, fallbackImage)
  if (fromBullets) return fromBullets

  throw new MindmapParseError(
    '心智圖需要至少包含 heading 或 bullet list 結構',
  )
}

export const MINDMAP_TEMPLATE = `# Mindmap 主題

## 分支一

### 子節點 1.1
### 子節點 1.2

## 分支二

### 子節點 2.1
### 子節點 2.2
`
