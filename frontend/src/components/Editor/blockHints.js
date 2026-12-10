import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'

// 圖片、嵌入頁面（![[頁面]]）這類自成一塊的內容
const isObject = (node) => node.type.name === 'image' || (node.type.name === 'wikilink' && node.attrs.transclusion)

function isObjectOnly(node) {
  if (node.type.name !== 'paragraph' || node.childCount === 0) return false
  let objects = true
  node.forEach((child) => { if (!isObject(child)) objects = false })
  return objects
}

const key = new PluginKey('blockHints')

function hintDecorations(state) {
  const { selection } = state
  const decorations = []
  const { $head } = selection
  // 沒有焦點時（例如剛打開頁面，選取停在文件開頭）不算在打字：版面要和閱讀頁一樣，切換時才不會多冒出提示
  const focused = key.getState(state).focused
  // 游標所在的標題、程式碼區塊：編輯提示（標題層級、程式語言欄）只在這時出現
  for (let depth = focused ? $head.depth : 0; depth > 0; depth--) {
    const node = $head.node(depth)
    if (node.type.name === 'heading' || node.type.spec.code) {
      const pos = $head.before(depth)
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'has-caret' }))
      break
    }
  }
  // 只放圖片或嵌入頁面的段落：編輯器在後面替游標留了一行，閱讀頁沒有。收起那一行，
  // 下方（繞排時是旁邊）的文字位置才和閱讀頁一樣；文字游標停在段落裡時再放回來，游標才看得到
  const typingIn = focused && selection instanceof TextSelection ? selection.$from.parent : null
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (node !== typingIn && isObjectOnly(node)) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-object-only' }))
    }
    return false
  })
  return DecorationSet.create(state.doc, decorations)
}

/**
 * Classes that let the editor look like the rendered page while keeping what
 * editing needs within reach: `has-caret` on the heading or code block the
 * cursor is in, and `is-object-only` on a paragraph that holds nothing but
 * images or embedded pages. The Markdown is unchanged.
 */
const ARROWS = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down' }

// 收起來的段落沒有可以放游標的行，瀏覽器的方向鍵會直接跳過它；
// 從相鄰段落往它的方向離開時，改由這裡把游標放進去（段落隨即恢復那一行）
function enterImageParagraph(view, event) {
  const dir = ARROWS[event.key]
  if (!dir || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
  const { selection, doc } = view.state
  if (!(selection instanceof TextSelection) || !selection.empty || !view.endOfTextblock(dir)) return false
  const back = dir === 'left' || dir === 'up'
  const { $head } = selection
  const edge = back ? $head.before() : $head.after()
  const $edge = doc.resolve(edge)
  const neighbour = back ? $edge.nodeBefore : $edge.nodeAfter
  if (!neighbour || !isObjectOnly(neighbour)) return false
  const target = back ? edge - 1 : edge + 1
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, target)).scrollIntoView())
  return true
}

// 焦點移到編輯器裡的欄位（例如程式碼區塊的語言欄）還算在編輯：提示要留著，欄位才不會被拿掉
export const leavesEditor = (view, event) => !view.dom.contains(event.relatedTarget)

const setFocused = (focused) => (view, event) => {
  if (!focused && !leavesEditor(view, event)) return false
  view.dispatch(view.state.tr.setMeta(key, { focused }))
  return false
}

export const blockHints = $prose(() => new Plugin({
  key,
  state: {
    init: () => ({ focused: false }),
    apply: (tr, previous) => tr.getMeta(key) ?? previous,
  },
  props: {
    decorations: hintDecorations,
    handleKeyDown: enterImageParagraph,
    handleDOMEvents: {
      focus: setFocused(true),
      blur: setFocused(false),
    },
  },
}))
