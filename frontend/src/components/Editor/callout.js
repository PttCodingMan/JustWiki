// The editor keeps callouts as plain `:::type … :::` text so the Markdown
// round-trips untouched; this plugin only decorates those blocks so they look
// like the viewer's callouts (ink line, tape-label marker) while editing.
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'

// 與 lib/markdown.js 註冊的 container 種類一致；其他名稱閱讀模式不會畫成 callout
const OPENING = /^:::(info|warning|tip|danger)\b/
const CLOSING = ':::'

/**
 * Given the text of consecutive top-level blocks, return each callout as the
 * range of block indexes it covers. A callout may sit in one block (soft line
 * breaks) or span several (blank lines between the markers).
 */
export function findCallouts(blocks) {
  const found = []
  for (let i = 0; i < blocks.length; i++) {
    const open = blocks[i].match(OPENING)
    if (!open) continue
    const rest = blocks[i].slice(open[0].length).trim()
    if (rest.endsWith(CLOSING)) {
      found.push({ type: open[1], start: i, end: i })
      continue
    }
    const close = blocks.findIndex((text, j) => j > i && text.trimEnd().endsWith(CLOSING))
    if (close === -1) continue
    found.push({ type: open[1], start: i, end: close })
    i = close
  }
  return found
}

export function buildDecorations(doc) {
  const blocks = []
  doc.forEach((node, offset) => {
    // 只看段落：程式碼區塊、標題裡示範 `:::tip` 語法的文字不是 callout
    blocks.push({ node, pos: offset, text: node.type.name === 'paragraph' ? node.textContent : '' })
  })
  const decorations = []
  for (const { type, start, end } of findCallouts(blocks.map((b) => b.text))) {
    for (let k = start; k <= end; k++) {
      const { node, pos } = blocks[k]
      const edges = `${k === start ? ' callout-block-first' : ''}${k === end ? ' callout-block-last' : ''}`
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: `callout-block callout-${type}${edges}` }))
    }
    const first = blocks[start]
    decorations.push(Decoration.inline(first.pos + 1, first.pos + 1 + 3 + type.length, { class: 'callout-marker' }))
    const last = blocks[end]
    const contentEnd = last.pos + 1 + last.node.content.size
    decorations.push(Decoration.inline(contentEnd - CLOSING.length, contentEnd, { class: 'callout-marker callout-marker-close' }))
  }
  return DecorationSet.create(doc, decorations)
}

const key = new PluginKey('callout-decorations')

export const calloutDecorations = $prose(() => new Plugin({
  key,
  state: {
    init: (_, state) => buildDecorations(state.doc),
    apply: (tr, previous) => (tr.docChanged ? buildDecorations(tr.doc) : previous),
  },
  props: {
    decorations: (state) => key.getState(state),
  },
}))
