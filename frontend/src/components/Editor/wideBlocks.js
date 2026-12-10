// 頁面有頁邊註時，放不下正文寬度的程式碼區塊會延伸到頁邊（.is-wide，見 lib/sidenotes.js）。
// 閱讀頁直接在區塊上加 class；編輯器不能這樣做：ProseMirror 會把寫進它 DOM 的 class 當成編輯，
// 重畫整個區塊，重畫又觸發排版，每一幀重來一次。所以這裡改用 node decoration，
// 只有過寬的區塊真的變了才更新。
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { hasMarginNotes } from '../../lib/sidenotes'

const key = new PluginKey('wideBlocks')
const px = (value) => parseFloat(value) || 0

// 和閱讀頁一樣只看最外層的程式碼區塊；callout 裡的區塊、Mermaid、心智圖在閱讀頁都不是 .code-block
function candidates(view) {
  const out = []
  view.state.doc.forEach((node, pos) => {
    if (!node.type.spec.code || node.attrs.language === 'mermaid') return
    const pre = view.nodeDOM(pos)
    if (pre?.nodeName !== 'PRE' || pre.classList.contains('callout-block')) return
    out.push({ pos, node, pre })
  })
  return out
}

// 和正文欄寬比，而不是和區塊現在的寬度比：區塊標上 .is-wide 變寬之後，判斷結果仍然一樣，不會來回切換
function measureWide(view) {
  const root = view.dom
  if (!hasMarginNotes(root)) return []
  const rs = getComputedStyle(root)
  const column = root.clientWidth - px(rs.paddingLeft) - px(rs.paddingRight)
  return candidates(view).filter(({ pre }) => {
    const code = pre.querySelector(':scope > code')
    const ps = getComputedStyle(pre)
    return code && code.scrollWidth > column - px(ps.paddingLeft) - px(ps.paddingRight) + 1
  }).map(({ pos }) => pos)
}

const markedPositions = (state) => key.getState(state)?.find().map((d) => d.from) ?? []

// 讓 .is-wide 的 decoration 和目前的版面一致。不用改時回傳過寬區塊的 DOM；
// 有改時送出 transaction 並回傳 null，接著的 view 更新會再排一次版
export function syncWideBlocks(view) {
  if (!key.getState(view.state)) return []
  const wanted = measureWide(view)
  const current = markedPositions(view.state)
  if (wanted.length === current.length && wanted.every((pos, i) => pos === current[i])) {
    return wanted.map((pos) => view.nodeDOM(pos))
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
