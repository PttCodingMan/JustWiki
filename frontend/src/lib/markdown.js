/**
 * Centralized markdown rendering pipeline.
 *
 * Both the Viewer (MarkdownViewer.jsx) and anywhere else that needs to render
 * markdown to HTML go through this module. This replaces the previous hand-
 * rolled regex parser, which diverged from the Milkdown editor's CommonMark+GFM
 * semantics and had subtle bugs at edge cases (nested lists, tables inside
 * blockquotes, fenced code containing `:::`, etc.).
 *
 * Extensions we layer on top of CommonMark + GFM:
 *   - Callout blocks:   :::info / :::warning / :::tip / :::danger
 *   - Sticky notes:     :::sticky [left|right] — a note pinned beside the text
 *   - Wikilinks:        [[slug]] and [[slug|display]]
 *   - Transclusion:     ![[slug]]
 *   - KaTeX:            inline `$...$` and block `$$...$$`
 *   - Mermaid:          ```mermaid code fences
 *   - Mindmap:          ```mindmap [lr|rl|both|tree|org|brace|timeline|fishbone|radial] code fences
 *   - Draw.io embed:    ::drawio[id]
 *   - GFM task lists:   - [ ] / - [x]
 *   - Image layout:     ![alt](src){.wrap-left width=40% rotate=90 tilt=-3}
 *   - Footnotes:        [^label] + [^label]: text; each note is also set
 *                       beside its first reference as a sidenote
 */
import MarkdownIt from 'markdown-it'
import container from 'markdown-it-container'
import footnote from 'markdown-it-footnote'
import katex from 'katex'

import { CALLOUT_ICONS, CALLOUT_TITLES } from './calloutTitles'
import { MINDMAP_FENCE_LANG, mindmapLayoutFromMeta } from './mindmapBlock'
import { splitLayoutSuffix, isEmptyLayout, imageLayoutClass, imageLayoutStyle } from './imageLayout'

function renderKatex(tex, displayMode) {
  try {
    return katex.renderToString(tex, { displayMode, throwOnError: false })
  } catch {
    return `<code class="katex-error">${escapeHtml(tex)}</code>`
  }
}

// Count trailing backslashes at position `pos - 1` and below.
// Used to distinguish `\$` (escaped) from `\\$` (literal backslash then $).
function countPrecedingBackslashes(src, pos) {
  let n = 0
  let i = pos - 1
  while (i >= 0 && src.charCodeAt(i) === 0x5c /* \ */) {
    n++
    i--
  }
  return n
}

// ── Inline rule: KaTeX `$...$`
function mathInlineRule(state, silent) {
  const start = state.pos
  if (state.src.charCodeAt(start) !== 0x24 /* $ */) return false
  // Avoid $$ (handled by block rule)
  if (state.src.charCodeAt(start + 1) === 0x24) return false
  // An odd number of preceding backslashes means the $ is escaped.
  if (countPrecedingBackslashes(state.src, start) % 2 === 1) return false

  // Find the closing $. Must be on the same line, and preceded by an
  // even number of backslashes (so `\$` is literal but `\\$` closes).
  let pos = start + 1
  let found = -1
  while (pos < state.posMax) {
    const ch = state.src.charCodeAt(pos)
    if (ch === 0x0a /* \n */) return false
    if (ch === 0x24 && countPrecedingBackslashes(state.src, pos) % 2 === 0) {
      found = pos
      break
    }
    pos++
  }
  if (found === -1) return false
  if (found === start + 1) return false  // empty $$

  const content = state.src.slice(start + 1, found)
  if (!silent) {
    const token = state.push('math_inline', 'span', 0)
    token.content = content
    token.markup = '$'
  }
  state.pos = found + 1
  return true
}

// ── Block rule: KaTeX `$$...$$` (on its own lines)
function mathBlockRule(state, startLine, endLine, silent) {
  const start = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (start + 1 >= max) return false
  if (state.src.charCodeAt(start) !== 0x24 || state.src.charCodeAt(start + 1) !== 0x24) return false
  if (silent) return true

  let nextLine = startLine
  let haveEndMarker = false
  const firstLineContent = state.src.slice(start + 2, max)

  // Same-line close: $$ inline $$
  if (firstLineContent.trim().endsWith('$$')) {
    const content = firstLineContent.trim().slice(0, -2).trim()
    const token = state.push('math_block', 'div', 0)
    token.block = true
    token.content = content
    token.markup = '$$'
    token.map = [startLine, startLine + 1]
    state.line = startLine + 1
    return true
  }

  // Multi-line close
  for (;;) {
    nextLine++
    if (nextLine >= endLine) break
    const lineStart = state.bMarks[nextLine] + state.tShift[nextLine]
    const lineMax = state.eMarks[nextLine]
    const line = state.src.slice(lineStart, lineMax)
    if (line.trim() === '$$') {
      haveEndMarker = true
      break
    }
  }

  const contentLines = []
  if (firstLineContent.trim() !== '') contentLines.push(firstLineContent)
  for (let i = startLine + 1; i < nextLine; i++) {
    const s = state.bMarks[i] + state.tShift[i]
    const e = state.eMarks[i]
    contentLines.push(state.src.slice(s, e))
  }

  const token = state.push('math_block', 'div', 0)
  token.block = true
  token.content = contentLines.join('\n')
  token.markup = '$$'
  token.map = [startLine, nextLine + (haveEndMarker ? 1 : 0)]
  state.line = nextLine + (haveEndMarker ? 1 : 0)
  return true
}

// ── Inline rule: @mention `@username` and `@@groupname`
// Ordering note: this rule must register BEFORE the wikilink and link
// rules (and before markdown-it's `text` rule consumes `@`) so the `@`
// character isn't swallowed as plain text first.
//
// Boundary rules: a mention may not be preceded by another `@`, by `/`
// (URL paths like `github.com/@octo`), or by an alphanumeric/underscore.
// That keeps `foo@bar.com` an email and `@@@bob` parses as junk rather
// than as nested mentions. Group must be tested BEFORE user — `@@bob`
// is a group, never a user. Interior dots are allowed (`@john.doe`); a
// trailing dot is sentence punctuation. Keep in step with
// backend/app/services/mention.py.
const MENTION_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?/

function mentionRule(state, silent) {
  const src = state.src
  const start = state.pos
  if (src.charCodeAt(start) !== 0x40 /* @ */) return false

  // Boundary check (negative lookbehind, hand-rolled because the
  // character before may be outside the inline parse window).
  if (start > 0) {
    const prev = src.charCodeAt(start - 1)
    const isWordChar =
      (prev >= 0x30 && prev <= 0x39) /* 0-9 */ ||
      (prev >= 0x41 && prev <= 0x5a) /* A-Z */ ||
      (prev >= 0x61 && prev <= 0x7a) /* a-z */ ||
      prev === 0x5f /* _ */ ||
      prev === 0x40 /* @ — rules out @@@ noise */ ||
      prev === 0x2f /* / — rules out URL paths */
    if (isWordChar) return false
  }

  const isGroup = src.charCodeAt(start + 1) === 0x40
  const nameStart = start + (isGroup ? 2 : 1)
  // Disallow `@@@bob` etc. — once we've consumed up to `nameStart`, the
  // next char must be a name char, not another `@`.
  if (src.charCodeAt(nameStart) === 0x40) return false

  const tail = src.slice(nameStart)
  const m = tail.match(MENTION_NAME_RE)
  if (!m) return false
  const name = m[0]

  if (!silent) {
    const token = state.push('mention', '', 0)
    token.meta = { name, group: isGroup }
  }
  state.pos = nameStart + name.length
  return true
}

// ── Inline rule: Wikilinks [[slug]] / [[slug|display]] / ![[slug]]
// A body is at most MAX_WIKILINK_BODY characters with no brackets or line
// breaks. The bounded sticky match stops at the next `[`, so a run of unclosed
// `[[` stays linear; searching ahead for `]]` from every opener was quadratic.
// Mirrors backend/app/services/markdown_text.py.
const MAX_WIKILINK_BODY = 1000
const WIKILINK_BODY_RE = new RegExp(`[^\\[\\]\\n]{1,${MAX_WIKILINK_BODY}}\\]\\]`, 'y')

function wikilinkRule(state, silent) {
  const src = state.src
  const start = state.pos
  const isTransclusion = src.charCodeAt(start) === 0x21 /* ! */ && src.charCodeAt(start + 1) === 0x5b && src.charCodeAt(start + 2) === 0x5b
  const isWikilink = src.charCodeAt(start) === 0x5b /* [ */ && src.charCodeAt(start + 1) === 0x5b

  if (!isTransclusion && !isWikilink) return false

  const openLen = isTransclusion ? 3 : 2
  WIKILINK_BODY_RE.lastIndex = start + openLen
  const match = WIKILINK_BODY_RE.exec(src)
  if (!match) return false
  const closeIdx = WIKILINK_BODY_RE.lastIndex - 2
  const inside = src.slice(start + openLen, closeIdx)

  if (!silent) {
    // Split on the FIRST `|` so display labels can themselves contain pipes.
    // `inside.split('|', 2)` in JS returns at most 2 elements (the second arg
    // is a limit, not a maxsplit), which silently drops anything after the
    // second pipe — not what we want.
    const pipeIdx = inside.indexOf('|')
    const slug = pipeIdx === -1 ? inside : inside.slice(0, pipeIdx)
    const display = pipeIdx === -1 ? slug : inside.slice(pipeIdx + 1)
    const token = state.push('wikilink', '', 0)
    token.meta = {
      slug: slug.trim(),
      display: display.trim(),
      transclusion: isTransclusion,
    }
  }

  state.pos = closeIdx + 2
  return true
}

// ── Inline rule: standalone `<br>` / `<br/>` / `<br />`
// We keep markdown-it's `html: false` for safety, so raw HTML normally gets
// escaped. Milkdown's commonmark preset, however, serializes empty paragraphs
// as `<br />` to preserve blank lines in WYSIWYG — a round-trip we depend on.
// Without this rule those lines would render as literal "<br />" text in the
// viewer. We only whitelist the zero-attribute form; anything with attributes
// (`<br onclick=...>`) falls through and is escaped as before.
function brRule(state, silent) {
  const src = state.src
  const start = state.pos
  // Fast reject: the inline parser hits this rule on every `<` character, and
  // most of those aren't `<br>`. Check `< b r` byte-by-byte (case-insensitive)
  // before allocating a substring for the regex. Saves O(n²) on big pages.
  if (src.charCodeAt(start) !== 0x3c /* < */) return false
  const c1 = src.charCodeAt(start + 1)
  if (c1 !== 0x62 /* b */ && c1 !== 0x42 /* B */) return false
  const c2 = src.charCodeAt(start + 2)
  if (c2 !== 0x72 /* r */ && c2 !== 0x52 /* R */) return false
  const match = src.slice(start).match(/^<br\s*\/?>/i)
  if (!match) return false
  if (!silent) {
    state.push('hardbreak', 'br', 0)
  }
  state.pos = start + match[0].length
  return true
}

// ── Inline rule: ::drawio[id]
function drawioRule(state, silent) {
  const src = state.src
  const start = state.pos
  if (src.charCodeAt(start) !== 0x3a /* : */ || src.charCodeAt(start + 1) !== 0x3a) return false
  // Accept both ::drawio[123] and Milkdown-escaped ::drawio\[123\]
  const remainder = src.slice(start + 2)
  const m = remainder.match(/^drawio\\?\[(\d+)\\?\]/)
  if (!m) return false
  if (!silent) {
    const token = state.push('drawio', '', 0)
    token.meta = { id: m[1] }
  }
  state.pos = start + 2 + m[0].length
  return true
}

// CJK-safe slugify — preserves Unicode letters (so Chinese/Japanese/Korean
// headings get readable anchor ids). Spaces collapse to `-`, punctuation
// drops. Intentionally not lowercased because CJK has no case.
function slugifyHeading(text) {
  return text
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
}

const FOOTNOTE_MARK_RE = /\[\^[^\]\s]+\]/g

// ── Core rule: inject unique id attrs on heading_open tokens so the TOC
// can jump to them via anchor scrolling.
function headingIdsRule(state) {
  const used = new Set()
  for (let i = 0; i < state.tokens.length; i++) {
    const tok = state.tokens[i]
    if (tok.type !== 'heading_open') continue
    const inline = state.tokens[i + 1]
    if (!inline || inline.type !== 'inline') continue
    // Footnote marks ([^1]) are not part of the heading's name
    const base = slugifyHeading(inline.content.replace(FOOTNOTE_MARK_RE, '')) || 'section'
    let slug = base
    let n = 1
    while (used.has(slug)) slug = `${base}-${n++}`
    used.add(slug)
    tok.attrSet('id', slug)
  }
}

// ── Core rule: promote `- [ ]` / `- [x]` paragraphs inside list items
// to rendered checkboxes. Runs after inline tokenization.
//
// Handles both "loose" lists (list_item_open → paragraph_open → inline) and
// "tight" lists, where markdown-it sets paragraph tokens' `hidden` flag and
// the first `inline` token sits directly after the list_item_open.
function taskListRule(state) {
  for (let i = 0; i < state.tokens.length - 1; i++) {
    if (state.tokens[i].type !== 'list_item_open') continue

    // Find the first `inline` token belonging to this list item.
    let inline = null
    for (let j = i + 1; j < state.tokens.length; j++) {
      const t = state.tokens[j]
      if (t.type === 'inline') { inline = t; break }
      if (t.type === 'list_item_close' || t.type === 'list_item_open') break
      // Skip over paragraph_open / paragraph_close tokens (tight or loose)
      if (t.type !== 'paragraph_open' && t.type !== 'paragraph_close') break
    }
    if (!inline) continue

    const children = inline.children
    if (!children || children.length === 0) continue
    const first = children[0]
    if (first.type !== 'text') continue
    const match = first.content.match(/^\[([ xX])\]\s+/)
    if (!match) continue

    const checked = match[1] !== ' '
    first.content = first.content.slice(match[0].length)
    inline.content = inline.content.slice(match[0].length)
    state.tokens[i].attrJoin('class', 'task-list-item')
    const checkboxToken = new state.Token('html_inline', '', 0)
    checkboxToken.content = `<input type="checkbox" ${checked ? 'checked ' : ''}disabled /> `
    children.unshift(checkboxToken)
  }
}

// ── Core rule: GFM only autolinks text with a scheme, a `www.` prefix or an
// email address. linkify-it's fuzzy matching also takes product names such as
// "Draw.io" or "Node.js" for domains (even inside headings), so those links
// are turned back into the plain text they came from.
const EXPLICIT_AUTOLINK = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)|@/i

function bareDomainAutolinkRule(state) {
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue
    const kids = block.children
    const kept = []
    for (let i = 0; i < kids.length; i++) {
      const text = kids[i + 1]
      const isBareDomain =
        kids[i].type === 'link_open' &&
        kids[i].markup === 'linkify' &&
        text?.type === 'text' &&
        kids[i + 2]?.type === 'link_close' &&
        !EXPLICIT_AUTOLINK.test(text.content)
      if (isBareDomain) {
        kept.push(text)
        i += 2
      } else {
        kept.push(kids[i])
      }
    }
    block.children = kept
  }
}

// ── Core rule: image layout suffix
// Runs after `text_join` so the `{...}` that follows an image is one text token.
function imageLayoutRule(state) {
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue
    const kids = block.children
    for (let i = 0; i < kids.length - 1; i++) {
      if (kids[i].type !== 'image' || kids[i + 1].type !== 'text') continue
      const split = splitLayoutSuffix(kids[i + 1].content)
      if (!split) continue
      kids[i].meta = { ...kids[i].meta, layout: split.layout }
      kids[i + 1].content = split.rest
    }
  }
}

// ── Footnotes as sidenotes
// The footnote list at the end of the page stays complete: narrow screens,
// the Plain themes and print read the notes there. On top of that, a note
// whose definition is only paragraphs is copied beside its first reference
// in running text as <span class="sidenote">, which the notebook themes set
// in the margin on wide screens (index.css, lib/sidenotes.js); its list item
// gets .has-sidenote so CSS can hide the duplicate. A note referenced only
// from a heading, table cell or callout stays in the list: those boxes sit
// apart from the running text the margin follows.
const SIDENOTE_HOSTS = new Set(['paragraph', 'bullet_list', 'ordered_list', 'list_item', 'blockquote'])
const SIDENOTE_BLOCK_PARTS = new Set(['paragraph_open', 'paragraph_close', 'footnote_anchor'])

function sidenoteRule(state) {
  const { tokens, env, md } = state
  if (!env.footnotes?.list) return
  const blockStart = tokens.findIndex((t) => t.type === 'footnote_block_open')
  if (blockStart < 0) return

  // Each definition's inline HTML, or nothing if it holds other blocks
  const notes = new Map()
  for (let i = blockStart; i < tokens.length; i++) {
    if (tokens[i].type !== 'footnote_open') continue
    const id = tokens[i].meta.id
    const parts = []
    let inlineOnly = true
    let j = i + 1
    for (; j < tokens.length && tokens[j].type !== 'footnote_close'; j++) {
      const t = tokens[j]
      if (t.type === 'inline') parts.push(md.renderer.renderInline(t.children || [], md.options, env))
      else if (!SIDENOTE_BLOCK_PARTS.has(t.type)) inlineOnly = false
    }
    if (inlineOnly && parts.length > 0) notes.set(id, parts.join('<br>'))
    i = j
  }

  const placed = new Set()
  const stack = []
  for (let i = 0; i < blockStart; i++) {
    const t = tokens[i]
    if (t.nesting === 1) stack.push(t.type.replace(/_open$/, ''))
    else if (t.nesting === -1) stack.pop()
    else if (t.type === 'inline' && stack.every((s) => SIDENOTE_HOSTS.has(s))) {
      for (const child of t.children || []) {
        const id = child.meta?.id
        if (child.type !== 'footnote_ref' || placed.has(id) || !notes.has(id)) continue
        child.meta.sidenote = notes.get(id)
        placed.add(id)
      }
    }
  }
  env.sidenotes = placed
}

function setupSidenotes(md) {
  md.core.ruler.push('sidenotes', sidenoteRule)
  const rules = md.renderer.rules
  // Book-style note numbers: a bare superscript numeral, no brackets
  rules.footnote_caption = (tokens, idx) => String(tokens[idx].meta.id + 1)
  const defaultRef = rules.footnote_ref
  rules.footnote_ref = (tokens, idx, options, env, self) => {
    // U+2060 WORD JOINER keeps the mark on the line of the word it annotates
    const ref = '\u2060' + defaultRef(tokens, idx, options, env, self)
      .replace('<sup class="footnote-ref">', '<sup class="footnote-ref" role="doc-noteref">')
    const note = tokens[idx].meta.sidenote
    if (!note) return ref
    const n = tokens[idx].meta.id + 1
    return `${ref}<span class="sidenote" role="note"><span class="sidenote-num">${n}</span>${note}</span>`
  }
  rules.footnote_block_open = () => '<section class="footnotes" role="doc-endnotes">\n<ol class="footnotes-list">\n'
  const defaultOpen = rules.footnote_open
  rules.footnote_open = (tokens, idx, options, env, self) => {
    const html = defaultOpen(tokens, idx, options, env, self)
    return env.sidenotes?.has(tokens[idx].meta.id)
      ? html.replace('class="footnote-item"', 'class="footnote-item has-sidenote"')
      : html
  }
}

// ── Sticky notes
// `:::sticky left` / `:::sticky right` (the default). The editor reads the
// same words (components/Editor/callout.js), and so does the HTML export.
export const STICKY_SIDES = ['left', 'right']
const STICKY_TILTS = 4

export function stickySide(info) {
  const word = String(info || '').trim().split(/\s+/)[1]
  return STICKY_SIDES.includes(word) ? word : 'right'
}

// ── Factory
export function createMarkdown() {
  const md = new MarkdownIt({
    html: false,        // don't allow raw HTML (we still sanitize downstream)
    linkify: true,
    breaks: false,
    typographer: false,
  })

  // GFM features: tables and strikethrough are already enabled in markdown-it
  // by default. Task lists we handle below.
  //
  // Wrap tables so wide ones scroll horizontally inside their own frame
  // instead of overflowing the article column.
  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  // Callouts
  for (const type of ['info', 'warning', 'tip', 'danger']) {
    md.use(container, type, {
      render: (tokens, idx) => {
        if (tokens[idx].nesting === 1) {
          return (
            `<div class="callout callout-${type}">` +
            `<div class="callout-title">` +
            `<span class="callout-icon">${CALLOUT_ICONS[type]}</span>` +
            `${CALLOUT_TITLES[type]}` +
            `</div>` +
            `<div class="callout-body">\n`
          )
        }
        return `</div></div>\n`
      },
    })
  }

  // Sticky notes: a short handwritten note floated beside the text. Each one
  // on the page leans a little differently, so a row of them looks stuck on
  // by hand rather than typeset.
  md.use(container, 'sticky', {
    render: (tokens, idx) => {
      if (tokens[idx].nesting !== 1) return `</div>\n`
      const side = stickySide(tokens[idx].info)
      let n = 0
      for (let i = 0; i < idx; i++) if (tokens[i].type === 'container_sticky_open') n++
      return `<div class="sticky-note sticky-note--${side} sticky-note--tilt-${n % STICKY_TILTS}" role="note">\n`
    },
  })

  // Math
  md.block.ruler.before('fence', 'math_block', mathBlockRule)
  md.inline.ruler.before('escape', 'math_inline', mathInlineRule)
  md.renderer.rules.math_inline = (tokens, idx) =>
    `<span class="katex-inline">${renderKatex(tokens[idx].content.trim(), false)}</span>`
  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="katex-block">${renderKatex(tokens[idx].content.trim(), true)}</div>`

  // Mentions (must run before `link` so `@` isn't consumed as plain text)
  md.inline.ruler.before('link', 'mention', mentionRule)
  md.renderer.rules.mention = (tokens, idx) => {
    const { name, group } = tokens[idx].meta
    const safe = md.utils.escapeHtml(name)
    if (group) {
      // No group profile page exists — render as a plain span so the
      // sigil is still visible and styled, but nothing navigates.
      return `<span class="mention mention-group" data-group="${safe}">@@${safe}</span>`
    }
    // User mentions deep-link to the user's profile page. The name regex
    // restricts characters to [A-Za-z0-9_.-] (never `.` alone or `..` at
    // the start), so it's URL-safe as-is.
    return `<a href="/u/${safe}" class="mention mention-user" data-user="${safe}">@${safe}</a>`
  }

  // Wikilinks (must run before `link` so `[[` isn't consumed as `[`)
  md.inline.ruler.before('link', 'wikilink', wikilinkRule)
  md.renderer.rules.wikilink = (tokens, idx) => {
    const { slug, display, transclusion } = tokens[idx].meta
    const safeSlug = md.utils.escapeHtml(slug)
    const safeDisplay = md.utils.escapeHtml(display)
    if (transclusion) {
      return (
        `<div class="transclusion">` +
        `<div class="transclusion-header"><a href="/page/${safeSlug}" class="wikilink transclusion-link">📄 ${safeDisplay}</a></div>` +
        `<div class="transclusion-content" data-transclude="${safeSlug}">Loading...</div>` +
        `</div>`
      )
    }
    return `<a href="/page/${safeSlug}" class="wikilink">${safeDisplay}</a>`
  }

  // Standalone <br> whitelist (must run before markdown-it's default tokenizer
  // consumes `<` as text). See brRule comment for rationale.
  md.inline.ruler.before('link', 'br_tag', brRule)

  // Draw.io directive
  md.inline.ruler.before('link', 'drawio', drawioRule)
  md.renderer.rules.drawio = (tokens, idx) => {
    const { id } = tokens[idx].meta
    return `<div class="drawio-embed" data-diagram-id="${id}"><div class="drawio-placeholder">Loading Draw.io diagram #${id}...</div></div>`
  }

  // Mermaid / mindmap: override fence rendering
  const defaultFence = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const info = (token.info || '').trim()
    const lang = info.split(/\s+/)[0] || ''
    if (lang === 'mermaid') {
      return `<div class="mermaid-block" data-mermaid="${encodeURIComponent(token.content.trim())}"><pre class="mermaid-loading">Loading diagram...</pre></div>`
    }
    if (lang === MINDMAP_FENCE_LANG) {
      const layout = mindmapLayoutFromMeta(info.slice(lang.length))
      return `<div class="mindmap-block" data-mindmap="${encodeURIComponent(token.content.trim())}" data-mindmap-layout="${layout}"></div>`
    }
    return defaultFence(tokens, idx, options, env, self)
  }

  // Task lists — core rule that runs once the full token list exists
  md.core.ruler.after('inline', 'task_lists', taskListRule)

  md.core.ruler.after('linkify', 'bare_domain_autolinks', bareDomainAutolinkRule)

  // Heading ids — after inline so inline.content is populated
  md.core.ruler.after('inline', 'heading_ids', headingIdsRule)

  md.core.ruler.after('text_join', 'image_layout', imageLayoutRule)
  const defaultImage = md.renderer.rules.image
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const img = defaultImage(tokens, idx, options, env, self)
    const layout = tokens[idx].meta?.layout
    if (!layout || isEmptyLayout(layout)) return img
    const style = imageLayoutStyle(layout)
    return (
      `<span class="${imageLayoutClass(layout)}"${style ? ` style="${style}"` : ''}>` +
      `<span class="jw-img-box">${img}</span></span>`
    )
  }

  // Footnotes: `[^label]` + `[^label]: text`. Inline `^[text]` stays off:
  // the editor has no node for it and would save it back as `^\[text]`.
  md.use(footnote)
  md.inline.ruler.disable('footnote_inline')
  setupSidenotes(md)

  // Open external links in a new tab (relative/wiki links kept as-is)
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = tokens[idx].attrGet('href') || ''
    if (/^https?:\/\//i.test(href)) {
      tokens[idx].attrSet('target', '_blank')
      tokens[idx].attrSet('rel', 'noopener noreferrer')
    }
    return defaultLinkOpen(tokens, idx, options, env, self)
  }

  return md
}

// Singleton — markdown-it is stateless across renders, and reconstructing it
// per-call would waste ~10ms in typical wiki pages.
const singletonMd = createMarkdown()

// `docId` prefixes footnote ids (`#fn-<docId>-1`), so a transcluded page's
// notes don't collide with the host page's.
export function renderMarkdown(source, { docId } = {}) {
  if (!source) return ''
  return singletonMd.render(source, docId ? { docId } : {})
}

// Lightweight renderer for places (currently: comments) that only need
// to render @user / @@group mentions and otherwise show plaintext. We
// intentionally do NOT run the full markdown pipeline here so a stray
// `**bold**` in a comment stays literal — comments have always been
// plain text and this keeps that contract while making mentions clickable.
//
// The output is sanitization-safe by construction: every byte of input
// is HTML-escaped, then mention regions are replaced with markup that
// only ever embeds the matched name, which is itself constrained to
// `[A-Za-z0-9_.-]` (starting alphanumeric, no trailing dot). Newlines are preserved as `<br>` so the existing
// `whitespace-pre-wrap` styling can be dropped on the consumer side
// without losing line breaks.
// Capture groups: (1) leading boundary char (or empty at start), (2) `@`
// or `@@` sigil, (3) name. Boundary class blocks alphanumeric, `_`, `@`,
// and `/` (URL paths) to stay in lockstep with the inline rule above.
const _MENTION_SCAN_RE = /(^|[^A-Za-z0-9_@/])(@@?)([A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?)/g

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]))
}

export function renderMentionsOnly(text) {
  if (!text) return ''
  const escaped = escapeHtml(text)
  // The escaped text has no `<` or `>` of its own, so the scan is unambiguous.
  const withMentions = escaped.replace(_MENTION_SCAN_RE, (_full, lead, sigil, name) => {
    if (sigil === '@@') {
      return `${lead}<span class="mention mention-group" data-group="${name}">@@${name}</span>`
    }
    return `${lead}<a href="/u/${name}" class="mention mention-user" data-user="${name}">@${name}</a>`
  })
  return withMentions.replace(/\n/g, '<br>')
}

// Milkdown preserves pasted `<br>` as raw HTML inline nodes, which then round-
// trip back into serialized markdown verbatim. Users reasonably expect clean
// markdown when copying/exporting, so we normalize those to CommonMark hard
// breaks (two trailing spaces + newline). Any following newline is absorbed
// to avoid turning `<br />\n` into an accidental paragraph break.
//
// Exception: inside GFM table rows (lines that start with `|`), converting
// `<br>` to `  \n` would split the table row across two lines and cause
// markdown-it to render spurious extra rows. We handle two sub-cases:
//
//   • Empty cell (Milkdown's remarkPreserveEmptyLinePlugin serializes empty
//     table cells as `<br />`): the `<br>` is the *only* non-whitespace
//     content in the cell — strip it entirely so the cell stays empty.
//
//   • Non-empty cell (user inserted a hard break via Shift+Enter): the `<br>`
//     has real text on either side — keep it as raw `<br>` so the viewer can
//     render it as an inline line break without breaking the table structure.
export function stripBrTags(source) {
  if (!source) return source
  return source.replace(/<br\s*\/?>[ \t]*\n?/gi, (match, offset) => {
    // Determine the start of the current line.
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1
    const line = source.slice(lineStart, offset)
    // Not a table row — convert to a CommonMark hard break.
    if (!/^\s*\|/.test(line)) return '  \n'

    // Inside a table row.  Check whether the <br> is the sole non-whitespace
    // content of its cell by inspecting the text between the nearest `|`
    // delimiters on each side of the match.
    const matchEnd = offset + match.length
    // Content before the match on the same line, back to the preceding `|`.
    const beforePipe = line.lastIndexOf('|')
    const before = beforePipe === -1 ? line : line.slice(beforePipe + 1)
    // Content after the match on the same line, up to the next `|` or EOL.
    const afterLine = source.slice(matchEnd)
    const nextPipe = afterLine.search(/[|\n]/)
    const after = nextPipe === -1 ? afterLine : afterLine.slice(0, nextPipe)

    if (/\S/.test(before) || /\S/.test(after)) {
      // Cell has real content — preserve the raw <br> tag so the viewer
      // can render it as an inline line break without corrupting the row.
      return match.replace(/[ \t]*\n?$/, '')
    }
    // Cell is empty — strip the <br> entirely.
    return ''
  })
}
