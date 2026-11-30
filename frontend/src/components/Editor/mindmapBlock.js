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

// index 是心智圖區塊在文件中的順序，與閱讀端 markdown-it 算出的順序一致
export function replaceMindmapBlock(view, index, block) {
  const { state } = view
  let target = null
  let seen = 0
  state.doc.descendants((node, pos) => {
    if (target) return false
    if (node.type.name === 'code_block' && node.attrs.language === MINDMAP_FENCE_LANG) {
      if (seen === index) target = { node, pos }
      seen += 1
      return false
    }
    return true
  })
  if (!target) return false
  const node = createMindmapNode(state.schema, block)
  view.dispatch(state.tr.replaceWith(target.pos, target.pos + target.node.nodeSize, node))
  return true
}
