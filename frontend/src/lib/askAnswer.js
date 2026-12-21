import { renderMarkdown } from './markdown'
import { sanitizeMarkdownHtml } from './transclusion'

// Same brackets as _CITATION_RE in backend/app/services/ask_prompt.py.
const CITATION_RE = /[[［【]\s*(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\s*[\]］】]/g
// A model's answer is text to read. Anything that would fetch on its own
// (an image address can carry page text out to another server) is removed.
const LOADS_BY_ITSELF = 'img, .transclusion, .mermaid-block, [data-mindmap], input'
const NOT_PROSE = 'code, pre, a'
const WORD_JOINER = '\u2060'

/**
 * An answer as HTML, with each `[n]` turned into a footnote mark.
 *
 * Marks are renumbered 1, 2, 3… in reading order, whatever passage numbers
 * the model cited; `marks[k - 1]` is the passage number behind mark k.
 * `sources` is null while the answer is still being written: marks then show
 * without links. Once known, a mark links to its note (`#noteId(k)`) and
 * numbers that name no listed source are dropped.
 */
export function renderAnswer(text, { sources, noteId }) {
  const template = document.createElement('template')
  template.innerHTML = sanitizeMarkdownHtml(renderMarkdown(text))
  const root = template.content
  root.querySelectorAll(LOADS_BY_ITSELF).forEach((el) => el.remove())

  const known = sources && new Set(sources.map((s) => s.n))
  const marks = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const textNodes = []
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement?.closest(NOT_PROSE)) textNodes.push(walker.currentNode)
  }
  for (const node of textNodes) {
    const parts = node.nodeValue.split(CITATION_RE)
    if (parts.length === 1) continue
    const fragment = document.createDocumentFragment()
    parts.forEach((part, i) => {
      if (i % 2 === 0) {
        // Models put a space before "[1]"; a mark sits against its word, and
        // the word joiner keeps it from starting a line on its own.
        const text = i < parts.length - 1 ? `${part.trimEnd()}${WORD_JOINER}` : part
        if (text) fragment.append(text)
        return
      }
      for (const n of part.match(/\d+/g).map(Number)) {
        if (known && !known.has(n)) continue
        if (!marks.includes(n)) marks.push(n)
        const k = marks.indexOf(n) + 1
        const sup = document.createElement('sup')
        sup.className = 'footnote-ref'
        if (known) {
          const link = document.createElement('a')
          link.href = `#${noteId(k)}`
          link.textContent = k
          sup.append(link)
        } else {
          sup.textContent = k
        }
        fragment.append(sup)
      }
    })
    node.replaceWith(fragment)
  }

  const holder = document.createElement('div')
  holder.append(root)
  return { html: holder.innerHTML, marks }
}
