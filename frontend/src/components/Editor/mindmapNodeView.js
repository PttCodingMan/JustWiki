import { $prose, $view } from '@milkdown/kit/utils'
import { NodeSelection, Plugin } from '@milkdown/kit/prose/state'
import { codeBlockWithMeta } from './codeBlockMeta'
import { MINDMAP_FENCE_LANG, mindmapLayoutFromMeta } from '../../lib/mindmapBlock'

export function isMindmapBlock(node) {
  return node.type.name === 'code_block' && node.attrs.language === MINDMAP_FENCE_LANG
}

export function mindmapBlockFromNode(node) {
  return { content: node.textContent, layout: mindmapLayoutFromMeta(node.attrs.meta) }
}

/**
 * Node views that show ```mindmap code blocks as a drawn mindmap. The editor
 * owns no React tree of its own here: `host.mount` receives an empty element
 * to render into (the Editor portals a MindmapView there), `host.update` the
 * block's new source, and `host.unmount` the id once the block is gone.
 * Other code blocks fall back to the schema's default rendering.
 *
 * `posOf(id)` is the block's current document position, so an edit made in
 * a dialog can be written back to the right node.
 */
// 模組層級遞增：StrictMode 會先建立再銷毀一個編輯器，兩個實例的 id 不能撞在一起
let nextId = 0

export function createMindmapNodeViews(host) {
  const positions = new Map()

  const view = $view(codeBlockWithMeta.node, () => (initialNode, _view, getPos) => {
    if (!isMindmapBlock(initialNode)) return null
    let node = initialNode
    const id = String(nextId++)
    const dom = document.createElement('div')
    dom.className = 'mindmap-block mindmap-node-view'
    dom.contentEditable = 'false'
    positions.set(id, getPos)
    host.mount(id, dom, mindmapBlockFromNode(node))

    return {
      dom,
      update(next) {
        if (!isMindmapBlock(next)) return false
        if (!next.sameMarkup(node) || !next.content.eq(node.content)) {
          host.update(id, mindmapBlockFromNode(next))
        }
        node = next
        return true
      },
      selectNode() {
        dom.classList.add('ProseMirror-selectednode')
      },
      deselectNode() {
        dom.classList.remove('ProseMirror-selectednode')
      },
      // 內容由 React 畫進 dom，不是 ProseMirror 的文件內容
      ignoreMutation: () => true,
      destroy() {
        positions.delete(id)
        host.unmount(id)
      },
    }
  })

  return { view, posOf: (id) => positions.get(id)?.() }
}

function trailingParagraphFix(state) {
  const last = state.doc.lastChild
  if (!last || !isMindmapBlock(last)) return null
  return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create())
}

/**
 * A drawn mindmap has no text cursor inside, so a document that ends with one
 * would leave nowhere to keep writing. Keep an empty paragraph after it; an
 * empty trailing paragraph does not change the saved markdown.
 */
export const mindmapTrailingParagraph = $prose(() => new Plugin({
  appendTransaction: (transactions, _old, state) =>
    transactions.some((tr) => tr.docChanged) ? trailingParagraphFix(state) : null,
  view(editorView) {
    const tr = trailingParagraphFix(editorView.state)
    // 載入時補的段落不算使用者的編輯，不進 undo 紀錄
    if (tr) editorView.dispatch(tr.setMeta('addToHistory', false))
    return {}
  },
}))

function selectMindmapNextTo(dir) {
  return (state, dispatch) => {
    const { $cursor } = state.selection
    if (!$cursor) return false
    const atEdge = dir < 0 ? $cursor.parentOffset === 0 : $cursor.parentOffset === $cursor.parent.content.size
    if (!atEdge) return false
    const $outside = state.doc.resolve(dir < 0 ? $cursor.before() : $cursor.after())
    const node = dir < 0 ? $outside.nodeBefore : $outside.nodeAfter
    if (!node || !isMindmapBlock(node)) return false
    const pos = dir < 0 ? $outside.pos - node.nodeSize : $outside.pos
    if (dispatch) dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)).scrollIntoView())
    return true
  }
}

const selectMindmapBefore = selectMindmapNextTo(-1)
const selectMindmapAfter = selectMindmapNextTo(1)

/**
 * Backspace / Delete next to a mindmap select it first, as with any block
 * that has no text cursor; the stock behaviour would merge the paragraph's
 * text into the mindmap's source. A second press deletes the selection.
 */
export const mindmapKeys = $prose(() => new Plugin({
  props: {
    handleKeyDown(view, event) {
      if (event.key === 'Backspace') return selectMindmapBefore(view.state, view.dispatch)
      if (event.key === 'Delete') return selectMindmapAfter(view.state, view.dispatch)
      return false
    },
  },
}))

export function selectMindmapAt(view, pos) {
  if (pos == null) return
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
}
