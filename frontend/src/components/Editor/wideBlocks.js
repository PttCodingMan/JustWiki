// 筆記本主題裡，放不下正文寬度的程式碼、表格、圖片和圖表會延伸到頁邊（.is-wide，見 lib/sidenotes.js）。
// 閱讀頁直接在區塊上加 class；編輯器不能這樣做：ProseMirror 會把寫進它 DOM 的 class 當成編輯，
// 重畫整個區塊，重畫又觸發排版，每一幀重來一次。所以這裡改用 node decoration，
// 只有過寬的區塊真的變了才更新。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { marginAvailable, naturalWidth, outgrowsColumn } from '../../lib/blockWidth'

const key = new PluginKey('wideBlocks')
const px = (value) => parseFloat(value) || 0

// 程式碼區塊裡的文字要多寬（含區塊內距）；callout 裡的區塊在閱讀頁不是 .code-block，不算
function codeWidth(pre) {
  const code = pre.querySelector(':scope > code')
  if (!code || pre.classList.contains('callout-block')) return 0
  const ps = getComputedStyle(pre)
  return code.scrollWidth + px(ps.paddingLeft) + px(ps.paddingRight)
}

// 最外層每個區塊：畫在頁面上的元素、它要多寬，以及這個寬度能不能縮（程式碼不能，放不下就要捲動）。
// Mermaid 的程式碼收起來，圖是緊接在後面的 widget
function measuredBlocks(view) {
  const out = []
  view.state.doc.forEach((node, pos) => {
    const dom = view.nodeDOM(pos)
    if (!dom || dom.nodeType !== Node.ELEMENT_NODE) return
    if (node.type.spec.code && node.attrs.language === 'mermaid') {
      const diagram = dom.nextElementSibling
      if (diagram?.classList.contains('mermaid-block')) out.push({ pos, el: diagram, width: naturalWidth(diagram, view.dom), scales: true })
    } else if (dom.nodeName === 'PRE') {
      out.push({ pos, el: dom, width: codeWidth(dom), scales: false })
    } else if (dom.matches('table, p, .mindmap-block')) {
      out.push({ pos, el: dom, width: naturalWidth(dom, view.dom), scales: true })
    }
  })
  return out
}

// 和正文欄寬比，而不是和區塊現在的寬度比：區塊標上 .is-wide 變寬之後，判斷結果仍然一樣，不會來回切換
function measureWide(view) {
  const root = view.dom
  if (!marginAvailable(root)) return []
  const rs = getComputedStyle(root)
  const column = root.clientWidth - px(rs.paddingLeft) - px(rs.paddingRight)
  return measuredBlocks(view).filter(({ width, scales }) => (scales ? outgrowsColumn(width, column) : width > column + 1))
}

const markedPositions = (state) => key.getState(state)?.find().map((d) => d.from) ?? []

// 讓 .is-wide 的 decoration 和目前的版面一致。不用改時回傳過寬區塊的 DOM；
// 有改時送出 transaction 並回傳 null，接著的 view 更新會再排一次版
export function syncWideBlocks(view) {
  if (!key.getState(view.state)) return []
  const wide = measureWide(view)
  const wanted = wide.map(({ pos }) => pos)
  const current = markedPositions(view.state)
  if (wanted.length === current.length && wanted.every((pos, i) => pos === current[i])) {
    return wide.map(({ el }) => el)
  }
  view.dispatch(view.state.tr.setMeta(key, wanted).setMeta('addToHistory', false))
  return null
}

export const wideBlocks = $prose(() => new Plugin({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, set) => {
      const wanted = tr.getMeta(key)
      if (!wanted) return set.map(tr.mapping, tr.doc)
      return DecorationSet.create(tr.doc, wanted.map((pos) => {
        const node = tr.doc.nodeAt(pos)
        return Decoration.node(pos, pos + node.nodeSize, { class: 'is-wide' })
      }))
    },
  },
  props: {
    decorations: (state) => key.getState(state),
  },
}))
