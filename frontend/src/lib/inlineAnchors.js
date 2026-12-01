// Inline comment anchors: a quote plus a little text on each side, found
// again in the rendered page by text search, so an anchor survives edits
// elsewhere on the page and only breaks when the quoted words change.

// Rendered by other code (embedded pages, diagrams, math) or verbatim code:
// their text is not prose a reader comments on.
const EXCLUDED = 'pre, [data-transclude], [data-mermaid], [data-diagram-id], [data-mindmap], .katex, svg'
const CONTEXT_LENGTH = 32
// Mirrors MAX_QUOTE_LEN in backend/app/routers/comments.py.
export const MAX_QUOTE_LENGTH = 2000

const MARK_SELECTOR = 'mark[data-comment-thread]'

function textIndex(root) {
  const nodes = []
  let text = ''
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(EXCLUDED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  let node
  while ((node = walker.nextNode())) {
    nodes.push({ node, start: text.length })
    text += node.data
  }
  return { text, nodes }
}

/** The anchor for `range`, or null when it isn't a commentable quote. */
export function anchorFromRange(root, range) {
  if (!root.contains(range.commonAncestorContainer)) return null
  if ([...root.querySelectorAll(EXCLUDED)].some((el) => range.intersectsNode(el))) return null
  if (range.startContainer.parentElement?.closest(EXCLUDED)) return null

  const { text, nodes } = textIndex(root)
  let start = Infinity
  let end = -Infinity
  for (const { node, start: offset } of nodes) {
    if (!range.intersectsNode(node)) continue
    const from = node === range.startContainer ? range.startOffset : 0
    const to = node === range.endContainer ? range.endOffset : node.data.length
    if (from >= to) continue
    start = Math.min(start, offset + from)
    end = Math.max(end, offset + to)
  }
  if (start >= end) return null
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  if (start === end || end - start > MAX_QUOTE_LENGTH) return null

  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: text.slice(end, end + CONTEXT_LENGTH),
  }
}

function sharedTail(a, b) {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

function sharedHead(a, b) {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

function findOffsets(text, anchor) {
  let best = null
  let bestScore = -1
  for (let at = text.indexOf(anchor.quote); at >= 0; at = text.indexOf(anchor.quote, at + 1)) {
    const end = at + anchor.quote.length
    const score = sharedTail(text.slice(0, at), anchor.prefix || '')
      + sharedHead(text.slice(end), anchor.suffix || '')
    if (score > bestScore) {
      best = { start: at, end }
      bestScore = score
    }
  }
  return best
}

function rangeAt(nodes, start, end) {
  const range = document.createRange()
  let started = false
  for (const { node, start: offset } of nodes) {
    const nodeEnd = offset + node.data.length
    if (!started && start < nodeEnd) {
      range.setStart(node, start - offset)
      started = true
    }
    if (started && end <= nodeEnd) {
      range.setEnd(node, end - offset)
      return range
    }
  }
  return null
}

/** A Range over the anchor's quote in `root`, or null when the quote is gone. */
export function locateAnchor(root, anchor) {
  const { text, nodes } = textIndex(root)
  const found = findOffsets(text, anchor)
  return found && rangeAt(nodes, found.start, found.end)
}

function wrap(root, start, end, id, label) {
  const { nodes } = textIndex(root)
  let first = true
  for (const { node, start: offset } of nodes) {
    const nodeEnd = offset + node.data.length
    if (nodeEnd <= start || offset >= end) continue
    let target = node
    if (start > offset) target = target.splitText(start - offset)
    if (end < nodeEnd) target.splitText(end - Math.max(start, offset))
    if (!target.data.trim() && target.parentElement?.closest('table, ul, ol')) continue
    const mark = document.createElement('mark')
    mark.dataset.commentThread = String(id)
    mark.className = 'comment-anchor'
    if (first) {
      mark.setAttribute('tabindex', '0')
      mark.setAttribute('role', 'button')
      if (label) mark.setAttribute('aria-label', label)
      first = false
    }
    target.replaceWith(mark)
    mark.append(target)
  }
}

/**
 * Mark each thread's quote in `root`. `threads` is a list of `{ id, anchor }`;
 * `label(anchor)` names the mark for assistive tech. Returns the ids whose
 * quote was found.
 */
export function placeAnchors(root, threads, { label } = {}) {
  const placed = []
  for (const { id, anchor } of threads) {
    const { text } = textIndex(root)
    const found = findOffsets(text, anchor)
    if (!found) continue
    wrap(root, found.start, found.end, id, label?.(anchor))
    placed.push(id)
  }
  return placed
}

export function clearAnchors(root) {
  const parents = new Set()
  root.querySelectorAll(MARK_SELECTOR).forEach((mark) => {
    parents.add(mark.parentNode)
    mark.replaceWith(...mark.childNodes)
  })
  parents.forEach((parent) => parent.normalize())
}
