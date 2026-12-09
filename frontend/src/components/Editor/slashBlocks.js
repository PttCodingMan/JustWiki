import { TextSelection } from '@milkdown/kit/prose/state'

const MERMAID_STARTER = 'graph TD\n    A[Start] --> B[End]'

function isEmptyParagraph(node) {
  return node.type.name === 'paragraph' && node.content.size === 0
}

/**
 * Insert a callout as three paragraphs (`:::type`, an empty one, `:::`) and
 * put the cursor in the empty one. The callout decorations only read
 * top-level paragraphs, so from inside a list or quote the callout goes after
 * the enclosing top-level block.
 */
export function insertCallout(view, type) {
  const { state } = view
  const { paragraph } = state.schema.nodes
  const blocks = [
    paragraph.create(null, state.schema.text(`:::${type}`)),
    paragraph.create(),
    paragraph.create(null, state.schema.text(':::')),
  ]
  const { $from } = state.selection
  const replacesEmptyBlock = $from.depth === 1 && isEmptyParagraph($from.parent)
  const at = replacesEmptyBlock ? $from.before(1) : $from.after(1)
  const tr = replacesEmptyBlock
    ? state.tr.replaceWith(at, $from.after(1), blocks)
    : state.tr.insert(at, blocks)
  const bodyStart = at + blocks[0].nodeSize + 1
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, bodyStart)).scrollIntoView())
}

export function insertMermaid(view) {
  const { state } = view
  const node = state.schema.nodes.code_block.create({ language: 'mermaid' }, state.schema.text(MERMAID_STARTER))
  const { $from } = state.selection
  const at = isEmptyParagraph($from.parent) ? $from.before() : null
  const tr = at == null ? state.tr.replaceSelectionWith(node) : state.tr.replaceWith(at, $from.after(), node)
  // replaceSelectionWith 會把游標留在插入的區塊尾端，所以從那裡就能找到區塊
  const $body = at == null ? tr.selection.$from : tr.doc.resolve(at + 1)
  const bodyStart = $body.start()
  // 範例整段選起來：直接打字就換成自己的圖，想留著範例就按方向鍵
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, bodyStart, bodyStart + $body.parent.content.size)).scrollIntoView())
}
