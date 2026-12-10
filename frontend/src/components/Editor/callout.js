// The editor keeps callouts as plain `:::type … :::` text so the Markdown
// round-trips untouched; this plugin only decorates those blocks so they look
// like the viewer's callouts while editing: the same ink line and tape label,
// with the `:::type` / `:::` markers tucked away. Sticky notes (`:::sticky`,
// optionally `left` or `right`) are handled the same way and drawn as a note
// in the flow of the text; only the viewer floats them beside it. Moving the
// cursor onto a marker shows it again, so it can still be edited as text.
// Clicking the label opens a menu that switches the callout's type or removes
// the callout while keeping its text.
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { CALLOUT_ICONS, CALLOUT_TITLES } from '../../lib/calloutTitles'
import i18n from '../../i18n'
import { leavesEditor } from './blockHints'

// 與 lib/markdown.js 註冊的 container 種類一致；其他名稱閱讀模式不會畫成 callout
export const CALLOUT_TYPES = ['info', 'warning', 'tip', 'danger', 'sticky']
const OPENING = /^:::(info|warning|tip|danger|sticky)\b/
const CLOSING = ':::'
// 便利貼的開頭可以帶 left / right，標記連同這個字一起收起來
const STICKY_SIDE = /^[ \t]+(?:left|right)(?=\s|$)/

/** Length of the opening marker at the start of `line`: `:::type`, plus `left`/`right` for a sticky note. */
export function openingLength(line, type) {
  const base = 3 + type.length
  if (type !== 'sticky') return base
  const side = line.slice(base).match(STICKY_SIDE)
  return side ? base + side[0].length : base
}

/**
 * Given the text of consecutive top-level blocks, return each callout as the
 * range of block indexes it covers. A callout may sit in one block (soft line
 * breaks) or span several (blank lines between the markers). `tails` is the
 * text a block ends with, where the closing marker is looked for: a `:::`
 * written right after a list item belongs to that item in Markdown.
 */
export function findCallouts(blocks, tails = blocks) {
  const found = []
  for (let i = 0; i < blocks.length; i++) {
    const open = blocks[i].match(OPENING)
    if (!open) continue
    const rest = blocks[i].slice(open[0].length).trim()
    if (rest.endsWith(CLOSING)) {
      found.push({ type: open[1], start: i, end: i })
      continue
    }
    const close = tails.findIndex((text, j) => j > i && text.trimEnd().endsWith(CLOSING))
    if (close === -1) continue
    found.push({ type: open[1], start: i, end: close })
    i = close
  }
  return found
}

const isBreak = (node) => !!node && (node.type.name === 'hardbreak' || node.type.name === 'hard_break')

function titleDOM(type, markerFrom) {
  const el = document.createElement('span')
  el.className = 'callout-title callout-editor-title'
  el.contentEditable = 'false'
  el.dataset.calloutType = type
  el.dataset.calloutPos = String(markerFrom)
  el.setAttribute('role', 'button')
  el.setAttribute('aria-haspopup', 'menu')
  const icon = document.createElement('span')
  icon.className = 'callout-icon'
  icon.innerHTML = CALLOUT_ICONS[type]
  const label = document.createElement('span')
  label.textContent = CALLOUT_TITLES[type]
  const caret = document.createElement('span')
  caret.className = 'callout-editor-caret'
  caret.setAttribute('aria-hidden', 'true')
  caret.textContent = '▾'
  el.append(icon, label, caret)
  return el
}

// 區塊最後一個文字區塊（段落本身，或清單、引用裡的最後一段）與它在文件中的位置
function lastTextblock(node, pos) {
  if (node.type.name === 'paragraph') return { node, pos }
  if (node.isTextblock || node.isLeaf || !node.lastChild) return null
  return lastTextblock(node.lastChild, pos + 1 + node.content.size - node.lastChild.nodeSize)
}

/** Every callout in `doc` with the positions of its blocks and markers. */
export function locateCallouts(doc) {
  const blocks = []
  doc.forEach((node, offset) => {
    // 只看段落：程式碼區塊、標題裡示範 `:::tip` 語法的文字不是 callout
    const tail = lastTextblock(node, offset)
    blocks.push({ node, pos: offset, text: node.type.name === 'paragraph' ? node.textContent : '', tail })
  })
  return findCallouts(blocks.map((b) => b.text), blocks.map((b) => b.tail?.node.textContent ?? '')).map(({ type, start, end }) => {
    const first = blocks[start]
    const last = { ...blocks[end].tail, top: blocks[end] }
    const markerFrom = first.pos + 1
    // 開頭那一段文字（到第一個換行節點為止），與 textContent 的開頭一一對應
    const lead = first.node.firstChild?.isText ? first.node.firstChild.text : first.text
    const markerTo = markerFrom + openingLength(lead, type)
    const afterMarker = first.node.childAfter(markerTo - markerFrom)
    const openHideTo = afterMarker.offset === markerTo - markerFrom && isBreak(afterMarker.node) ? markerTo + 1 : markerTo
    const contentEnd = last.pos + 1 + last.node.content.size
    const closeFrom = contentEnd - CLOSING.length
    const rel = closeFrom - last.pos - 1
    const beforeClose = last.node.childBefore(rel)
    const closeHideFrom = rel > 0 && isBreak(beforeClose.node) && beforeClose.offset + 1 === rel ? closeFrom - 1 : closeFrom
    return {
      type,
      blocks: blocks.slice(start, end + 1),
      closer: last,
      markerFrom,
      markerTo,
      openHideTo,
      closeFrom,
      closeHideFrom,
      contentEnd,
      openerOnly: first.text.trim().length === openingLength(first.text.trim(), type) && end !== start,
      closerOnly: last.top.node === last.node && last.node.textContent.trim() === CLOSING && end !== start,
    }
  })
}

/**
 * Decorations for every callout in `doc`. `selection` (optional) is the
 * editor selection: a marker the selection touches stays visible as text.
 */
export function buildDecorations(doc, selection = null) {
  const touches = (from, to) => !!selection && selection.from <= to && selection.to >= from
  const decorations = []
  for (const c of locateCallouts(doc)) {
    const lastBlock = c.blocks[c.blocks.length - 1]
    // 類型選單的 ▾ 只在游標停在這個提示框時出現，平常標籤和閱讀頁一樣
    const active = touches(c.blocks[0].pos, lastBlock.pos + lastBlock.node.nodeSize) ? ' callout-has-caret' : ''
    c.blocks.forEach(({ node, pos }, k) => {
      const edges = `${k === 0 ? ' callout-block-first' : ''}${k === c.blocks.length - 1 ? ' callout-block-last' : ''}`
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: `callout-block callout-${c.type}${edges}${active}` }))
    })

    // Opening marker `:::type`, plus the line break that follows it.
    if (touches(c.markerFrom, c.markerTo)) {
      decorations.push(Decoration.inline(c.markerFrom, c.markerTo, { class: 'callout-marker' }))
    } else {
      decorations.push(Decoration.widget(c.markerFrom, () => titleDOM(c.type, c.markerFrom), {
        side: -1,
        key: `callout-title-${c.type}-${c.markerFrom}`,
        ignoreSelection: true,
      }))
      decorations.push(Decoration.inline(c.markerFrom, c.openHideTo, { class: 'callout-marker callout-marker-hidden' }))
      // A paragraph holding nothing but `:::type` shows only the label, not an empty line under it.
      if (c.openerOnly) {
        const first = c.blocks[0]
        decorations.push(Decoration.node(first.pos, first.pos + first.node.nodeSize, { class: 'callout-opener-only' }))
      }
    }

    // Closing marker `:::`, plus the line break before it.
    const last = c.blocks[c.blocks.length - 1]
    if (touches(c.closeFrom, c.contentEnd)) {
      decorations.push(Decoration.inline(c.closeFrom, c.contentEnd, { class: 'callout-marker callout-marker-close' }))
    } else {
      decorations.push(Decoration.inline(Math.max(c.closeHideFrom, c.closer.pos + 1), c.contentEnd, { class: 'callout-marker callout-marker-hidden' }))
      // A paragraph holding nothing but `:::` would leave an empty line.
      if (c.closerOnly) {
        decorations.push(Decoration.node(last.pos, last.pos + last.node.nodeSize, { class: 'callout-closer-hidden' }))
      }
    }
  }
  return DecorationSet.create(doc, decorations)
}

/** Turn the callout opening at `markerFrom` back into plain text: drop both markers, keep the content. */
export function removeCallout(view, markerFrom) {
  const { state } = view
  const c = locateCallouts(state.doc).find((x) => x.markerFrom === markerFrom)
  if (!c) return false
  let tr = state.tr
  // Back to front, so earlier positions stay valid.
  const last = c.blocks[c.blocks.length - 1]
  if (c.closerOnly) tr = tr.delete(last.pos, last.pos + last.node.nodeSize)
  else tr = tr.delete(c.closeHideFrom, c.contentEnd)
  const first = c.blocks[0]
  if (c.openerOnly) tr = tr.delete(first.pos, first.pos + first.node.nodeSize)
  else tr = tr.delete(c.markerFrom, c.openHideTo)
  view.dispatch(tr.scrollIntoView())
  return true
}

/** Replace the `:::old` marker at `markerFrom` with `:::next`. Returns false if the text moved. */
export function switchCalloutType(view, markerFrom, from, to) {
  const { state } = view
  const end = markerFrom + 3 + from.length
  if (end > state.doc.content.size || state.doc.textBetween(markerFrom, end) !== `:::${from}`) return false
  if (from === to) return true
  // 便利貼換成別的種類時，left / right 一起拿掉
  const lead = state.doc.resolve(markerFrom).parent.firstChild
  const replaceTo = markerFrom + openingLength(lead?.isText ? lead.text : '', from)
  view.dispatch(state.tr.insertText(`:::${to}`, markerFrom, Math.max(end, replaceTo)))
  return true
}

class TypeMenu {
  constructor() {
    this.el = null
    this.onOutside = (e) => { if (this.el && !this.el.contains(e.target)) this.close() }
    this.onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); this.close() } }
  }

  open(view, anchor) {
    this.close()
    const current = anchor.dataset.calloutType
    const markerFrom = Number(anchor.dataset.calloutPos)
    const menu = document.createElement('div')
    menu.className = 'callout-type-menu'
    menu.setAttribute('role', 'menu')
    for (const type of CALLOUT_TYPES) {
      const item = document.createElement('button')
      item.type = 'button'
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('aria-checked', String(type === current))
      item.className = `callout-type-item callout-${type}${type === current ? ' is-current' : ''}`
      const icon = document.createElement('span')
      icon.className = 'callout-icon'
      icon.innerHTML = CALLOUT_ICONS[type]
      const label = document.createElement('span')
      label.textContent = CALLOUT_TITLES[type]
      item.append(icon, label)
      item.addEventListener('mousedown', (e) => {
        e.preventDefault()
        switchCalloutType(view, markerFrom, current, type)
        this.close()
        view.focus()
      })
      menu.appendChild(item)
    }
    const sep = document.createElement('div')
    sep.className = 'callout-type-sep'
    menu.appendChild(sep)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.setAttribute('role', 'menuitem')
    remove.className = 'callout-type-item callout-type-remove'
    remove.textContent = i18n.t('calloutMenu.remove')
    remove.addEventListener('mousedown', (e) => {
      e.preventDefault()
      removeCallout(view, markerFrom)
      this.close()
      view.focus()
    })
    menu.appendChild(remove)
    document.body.appendChild(menu)
    const r = anchor.getBoundingClientRect()
    Object.assign(menu.style, { position: 'fixed', left: `${r.left}px`, top: `${r.bottom + 6}px`, zIndex: '200' })
    const m = menu.getBoundingClientRect()
    if (r.bottom + 6 + m.height > window.innerHeight - 8) menu.style.top = `${Math.max(8, r.top - 6 - m.height)}px`
    this.el = menu
    document.addEventListener('mousedown', this.onOutside, true)
    document.addEventListener('keydown', this.onKey, true)
  }

  close() {
    if (!this.el) return
    this.el.remove()
    this.el = null
    document.removeEventListener('mousedown', this.onOutside, true)
    document.removeEventListener('keydown', this.onKey, true)
  }
}

const key = new PluginKey('callout-decorations')

// Home / End（Mac 的 ⌘← / ⌘→）移到「這一行」的頭尾。藏起來的 `:::type` 和 `:::` 沒有寬度，
// 瀏覽器把它們算在同一行，游標會落到標記外，接著打的字就跑到 callout 外面
function lineKeyEdge(event) {
  if (event.altKey || event.ctrlKey) return null
  if (event.key === 'End' || (event.metaKey && event.key === 'ArrowRight')) return 'end'
  if (event.key === 'Home' || (event.metaKey && event.key === 'ArrowLeft')) return 'start'
  return null
}

// 游標在 callout 文字的第一行按 Home、最後一行按 End 時自己移到文字邊緣；其他位置照瀏覽器原本的行為。
// 游標已經在標記裡（方向鍵一格一格移進去的）就不攔，標記還是可以改
function moveToTextEdge(view, event) {
  const edge = lineKeyEdge(event)
  if (!edge) return false
  const { selection, doc } = view.state
  if (!(selection instanceof TextSelection)) return false
  const head = selection.head
  const c = locateCallouts(doc).find((x) => x.markerFrom <= head && head <= x.contentEnd)
  if (!c) return false
  const first = c.blocks[0]
  let target = null
  // 和文字邊緣在同一行才攔，比兩個位置的垂直中點：標籤自己佔一行，用 endOfTextblock 判斷第一行會算錯，
  // 行內元素又讓同一行的 top 相差幾 px。量的一律是看得到的字：文字開頭量後面的字，文字結尾量前面的字，
  // 另一側是藏起來的標記，量不出位置
  const middle = (pos, side) => {
    const r = view.coordsAtPos(pos, side)
    return { y: (r.top + r.bottom) / 2, h: r.bottom - r.top }
  }
  const sameLine = (a, b) => Math.abs(a.y - b.y) < Math.min(a.h, b.h) / 2
  if (edge === 'start' && head >= c.openHideTo && head <= first.pos + 1 + first.node.content.size &&
      sameLine(middle(head, head > c.openHideTo ? -1 : 1), middle(c.openHideTo, 1))) {
    target = c.openHideTo
  }
  if (edge === 'end' && head >= c.closer.pos + 1 && head <= c.closeHideFrom &&
      sameLine(middle(head, head < c.closeHideFrom ? 1 : -1), middle(c.closeHideFrom, -1))) {
    target = c.closeHideFrom
  }
  if (target == null) return false
  const anchor = event.shiftKey ? selection.anchor : target
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, anchor, target)).scrollIntoView())
  return true
}

export const calloutDecorations = $prose(() => {
  const menu = new TypeMenu()
  return new Plugin({
    key,
    // 沒有焦點時（剛打開頁面，選取停在文件開頭）不顯示標記，提示框和閱讀頁一樣；切換到編輯時才不會多冒出 `:::`
    state: {
      init: (_, state) => ({ focused: false, decorations: buildDecorations(state.doc) }),
      apply: (tr, previous, _old, state) => {
        const focused = tr.getMeta(key)?.focused ?? previous.focused
        if (!tr.docChanged && !tr.selectionSet && focused === previous.focused) return previous
        return { focused, decorations: buildDecorations(state.doc, focused ? state.selection : null) }
      },
    },
    props: {
      decorations: (state) => key.getState(state).decorations,
      handleKeyDown: moveToTextEdge,
      handleDOMEvents: {
        focus: (view) => { view.dispatch(view.state.tr.setMeta(key, { focused: true })); return false },
        blur: (view, event) => {
          if (leavesEditor(view, event)) view.dispatch(view.state.tr.setMeta(key, { focused: false }))
          return false
        },
        mousedown: (view, event) => {
          const title = event.target.closest?.('.callout-editor-title')
          if (!title || !view.dom.contains(title)) return false
          event.preventDefault()
          menu.open(view, title)
          return true
        },
      },
    },
    view: () => ({ destroy: () => menu.close() }),
  })
})
