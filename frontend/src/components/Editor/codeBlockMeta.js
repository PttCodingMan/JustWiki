import { codeBlockSchema } from '@milkdown/kit/preset/commonmark'

// Milkdown 內建的 code block 只保留 fence 的語言，` ```mindmap radial ` 這類語言後面的參數
// 存檔時會被丟掉；心智圖區塊靠它記版面，所以另存成 meta 屬性並寫回 fence
export const codeBlockWithMeta = codeBlockSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx)
  return {
    ...base,
    attrs: { ...base.attrs, meta: { default: '', validate: 'string' } },
    parseDOM: base.parseDOM.map((rule) => ({
      ...rule,
      getAttrs: (dom) => ({ ...rule.getAttrs(dom), meta: dom.dataset.meta ?? '' }),
    })),
    toDOM: (node) => {
      const [tag, attrs, ...rest] = base.toDOM(node)
      return node.attrs.meta ? [tag, { ...attrs, 'data-meta': node.attrs.meta }, ...rest] : [tag, attrs, ...rest]
    },
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, type) => {
        state.openNode(type, { language: node.lang ?? '', meta: node.meta ?? '' })
        if (node.value) state.addText(node.value)
        state.closeNode()
      },
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, node) => {
        state.addNode('code', undefined, node.content.firstChild?.text || '', {
          lang: node.attrs.language,
          meta: node.attrs.meta || undefined,
        })
      },
    },
  }
})
