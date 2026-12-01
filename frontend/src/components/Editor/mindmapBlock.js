import { MINDMAP_FENCE_LANG } from '../../lib/mindmapBlock'

function createMindmapNode(schema, { content, layout }) {
  const text = content ? schema.text(content) : null
  return schema.nodes.code_block.create({ language: MINDMAP_FENCE_LANG, meta: layout }, text)
}

function isEmptyParagraph(node) {
  return node.type.name === 'paragraph' && node.content.size === 0
}

export function insertMindmapBlock(view, block) {
  const { state } = view
  const node = createMindmapNode(state.schema, block)
  const { $from } = state.selection
  // 從斜線選單插入時游標停在清空的段落上，直接換掉它，不留一行空段落
  const tr = isEmptyParagraph($from.parent)
    ? state.tr.replaceWith($from.before(), $from.after(), node)
    : state.tr.replaceSelectionWith(node)
  view.dispatch(tr.scrollIntoView())
}

export function replaceMindmapBlockAt(view, pos, block) {
  const { state } = view
  const target = pos == null ? null : state.doc.nodeAt(pos)
  if (!target || target.type.name !== 'code_block' || target.attrs.language !== MINDMAP_FENCE_LANG) {
    return false
  }
  const node = createMindmapNode(state.schema, block)
  view.dispatch(state.tr.replaceWith(pos, pos + target.nodeSize, node))
  return true
}
