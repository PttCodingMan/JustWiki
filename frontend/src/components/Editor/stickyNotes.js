// 便利貼在閱讀頁浮在文字旁，旁邊的段落繞著它換行。編輯器裡一則便利貼是幾個並排的段落
// （`:::sticky`、內容、`:::`），CSS 沒辦法把它們當成一張紙浮起來，所以平常畫一份和閱讀頁
// 相同的便利貼，原本的段落收起來；點它或用方向鍵移進去才展開成可編輯的段落（見 callout.js），
// 游標離開又變回浮動的便利貼。和 Mermaid 圖、頁邊註同一個做法，Markdown 不變。
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { serializerCtx } from '@milkdown/kit/core'
import { $prose } from '@milkdown/kit/utils'
import { locateCallouts } from './callout'
import { renderMarkdown, STICKY_TILTS } from '../../lib/markdown'
import { sanitizeMarkdownHtml } from '../../lib/transclusion'

const key = new PluginKey('stickyNotes')

const touches = (selection, note) => {
  const last = note.blocks[note.blocks.length - 1]
  return selection.from <= last.pos + last.node.nodeSize && selection.to >= note.blocks[0].pos
}

function noteDOM(html, index) {
  const holder = document.createElement('div')
  holder.innerHTML = html
  const note = holder.querySelector('.sticky-note')
  // 單獨渲染一則時它永遠是第一則；傾斜角要照它在整頁的順序，和閱讀頁一樣
  note.className = note.className.replace(/sticky-note--tilt-\d+/, `sticky-note--tilt-${index % STICKY_TILTS}`)
  note.contentEditable = 'false'
  return note
}

function buildDecorations(state, serialize) {
  const decorations = []
  const notes = locateCallouts(state.doc).filter((c) => c.type === 'sticky')
  notes.forEach((note, index) => {
    if (touches(state.selection, note)) return
    const source = state.schema.topNodeType.create(null, note.blocks.map((b) => b.node))
    const html = sanitizeMarkdownHtml(renderMarkdown(serialize(source)))
    // 編輯器認得、閱讀頁卻不當成便利貼的寫法（例如結尾標記寫壞了），就照原樣顯示段落，不收起來
    if (!/class="sticky-note /.test(html)) return
    decorations.push(Decoration.widget(note.blocks[0].pos, () => noteDOM(html, index), {
      side: -1,
      ignoreSelection: true,
      key: `sticky-${index}-${html}`,
    }))
    for (const { node, pos } of note.blocks) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'sticky-folded' }))
    }
  })
  return DecorationSet.create(state.doc, decorations)
}

// 便利貼裡第一個可以打字的位置：只有 `:::sticky` 的段落跳過，到下一段的開頭
function textStart(note) {
  const second = note.blocks[1]
  if (note.openerOnly && second) return second.pos + 1
  return note.openHideTo
}

// 最後一個可以打字的位置：結尾的 `:::` 之前
function textEnd(note) {
  const last = note.blocks[note.blocks.length - 1]
  if (note.closerOnly && note.blocks.length > 1) {
    const before = note.blocks[note.blocks.length - 2]
    return before.pos + before.node.nodeSize - 1
  }
  return Math.max(note.closeHideFrom, last.pos + 1)
}

function open(view, note, atEnd = false) {
  const pos = atEnd ? textEnd(note) : textStart(note)
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))).scrollIntoView())
  view.focus()
  return true
}

const foldedNotes = (state) => locateCallouts(state.doc).filter((c) => c.type === 'sticky' && !touches(state.selection, c))

const ARROWS = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down' }

// 收起來的段落沒有行可以放游標，瀏覽器的方向鍵會跳過它；從相鄰段落往它的方向離開時把游標放進去
function enterNote(view, event) {
  const dir = ARROWS[event.key]
  if (!dir || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
  const { selection } = view.state
  if (!(selection instanceof TextSelection) || !selection.empty || !view.endOfTextblock(dir)) return false
  const back = dir === 'left' || dir === 'up'
  const { $head } = selection
  const edge = back ? $head.before(1) : $head.after(1)
  const note = foldedNotes(view.state).find((c) => {
    const last = c.blocks[c.blocks.length - 1]
    return back ? last.pos + last.node.nodeSize === edge : c.blocks[0].pos === edge
  })
  return note ? open(view, note, back) : false
}

export const stickyNotes = $prose((ctx) => new Plugin({
  key,
  state: {
    init: (_, state) => buildDecorations(state, ctx.get(serializerCtx)),
    apply: (tr, previous, _old, state) =>
      (tr.docChanged || tr.selectionSet ? buildDecorations(state, ctx.get(serializerCtx)) : previous),
  },
  props: {
    decorations: (state) => key.getState(state),
    handleKeyDown: enterNote,
    handleDOMEvents: {
      mousedown: (view, event) => {
        const copy = event.target.closest?.('.sticky-note')
        if (!copy || !view.dom.contains(copy) || copy.closest('.transclusion')) return false
        event.preventDefault()
        const at = view.posAtDOM(copy, 0)
        const note = foldedNotes(view.state).find((c) => c.blocks[0].pos === at)
        return note ? open(view, note) : false
      },
    },
  },
}))
