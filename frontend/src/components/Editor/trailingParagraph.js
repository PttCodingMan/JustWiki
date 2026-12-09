import { Plugin } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'

// 沒有文字游標的區塊（數學公式、分隔線）與游標出不去的區塊（表格、程式碼、心智圖）
function leavesNowhereToType(node) {
  return node.isAtom || !!node.type.spec.code || node.type.name === 'table'
}

function trailingParagraphFix(state) {
  const last = state.doc.lastChild
  if (!last || !leavesNowhereToType(last)) return null
  return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create())
}

/**
 * A document that ends with a block you cannot type after (a formula, a
 * table, a code block…) would leave nowhere to keep writing. Keep an empty
 * paragraph after it; an empty trailing paragraph does not change the saved
 * markdown.
 */
export const trailingParagraph = $prose(() => new Plugin({
  appendTransaction: (transactions, _old, state) =>
    transactions.some((tr) => tr.docChanged) ? trailingParagraphFix(state) : null,
  view(editorView) {
    const tr = trailingParagraphFix(editorView.state)
    // 載入時補的段落不算使用者的編輯，不進 undo 紀錄
    if (tr) editorView.dispatch(tr.setMeta('addToHistory', false))
    return {}
  },
}))
