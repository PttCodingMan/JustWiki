import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { drawMermaid } from '../../lib/mermaidDraw'

const isMermaid = (node) => !!node.type.spec.code && node.attrs.language?.toLowerCase() === 'mermaid'

function previewDOM(code) {
  const el = document.createElement('div')
  el.className = 'mermaid-block'
  el.contentEditable = 'false'
  el.dataset.code = code
  // 和閱讀頁相同的載入中佔位
  el.innerHTML = '<pre class="mermaid-loading">Loading diagram...</pre>'
  drawMermaid(el, code)
  return el
}

function previewDecorations(doc) {
  const decorations = []
  doc.descendants((node, pos) => {
    if (!node.type.spec.code) return true
    if (isMermaid(node)) {
      const code = node.textContent.trim()
      decorations.push(Decoration.widget(pos + node.nodeSize, () => previewDOM(code), {
        side: -1,
        ignoreSelection: true,
        key: `mermaid-${code}`,
      }))
    }
    return false
  })
  return DecorationSet.create(doc, decorations)
}

function openCode(view, preview) {
  const after = view.posAtDOM(preview, 0)
  const $after = view.state.doc.resolve(after)
  const code = $after.nodeBefore
  if (!code || !isMermaid(code)) return false
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, after - 1)).scrollIntoView())
  view.focus()
  return true
}

const ARROWS = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down' }

// 程式碼平常收起來，瀏覽器的方向鍵進不去；從相鄰段落往它的方向離開時把游標放進去
function enterCode(view, event) {
  const dir = ARROWS[event.key]
  if (!dir || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
  const { selection, doc } = view.state
  if (!(selection instanceof TextSelection) || !selection.empty || isMermaid(selection.$head.parent)) return false
  if (!view.endOfTextblock(dir)) return false
  const back = dir === 'left' || dir === 'up'
  const edge = back ? selection.$head.before() : selection.$head.after()
  const $edge = doc.resolve(edge)
  const neighbour = back ? $edge.nodeBefore : $edge.nodeAfter
  if (!neighbour || !isMermaid(neighbour)) return false
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, back ? edge - 1 : edge + 1)).scrollIntoView())
  return true
}

/**
 * A Mermaid code block shows its diagram, as on the page. The code is folded
 * away until the cursor is in it (see the CSS); clicking the diagram or
 * arrowing into it opens the code, and the diagram stays below it as a live
 * preview while it is edited.
 */
export const mermaidPreview = $prose(() => new Plugin({
  props: {
    decorations: (state) => previewDecorations(state.doc),
    handleKeyDown: enterCode,
    handleDOMEvents: {
      mousedown: (view, event) => {
        const preview = event.target.closest?.('.mermaid-block')
        if (!preview || !view.dom.contains(preview)) return false
        event.preventDefault()
        return openCode(view, preview)
      },
    },
  },
  // Mermaid 把主題色寫死在 SVG 裡，換主題時要重畫（閱讀頁也一樣）
  view(view) {
    if (typeof MutationObserver === 'undefined') return {}
    const observer = new MutationObserver(() => {
      view.dom.querySelectorAll('.mermaid-block[data-code]').forEach((el) => drawMermaid(el, el.dataset.code))
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'data-font'] })
    return { destroy: () => observer.disconnect() }
  },
}))
