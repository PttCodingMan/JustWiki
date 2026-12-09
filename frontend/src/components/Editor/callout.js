// The editor keeps callouts as plain `:::type … :::` text so the Markdown
// round-trips untouched; this plugin only decorates those blocks so they look
// like the viewer's callouts while editing: the same ink line and tape label,
// with the `:::type` / `:::` markers tucked away. Sticky notes (`:::sticky`,
// optionally `left` or `right`) are handled the same way and drawn as a note
// in the flow of the text; only the viewer floats them beside it. Moving the
// cursor onto a marker shows it again, so it can still be edited as text.
// Clicking the label
// opens a menu that switches the callout's type or removes the callout while
// keeping its text.
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { CALLOUT_ICONS, CALLOUT_TITLES } from '../../lib/calloutTitles'
import i18n from '../../i18n'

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
 * breaks) or span several (blank lines between the markers).
 */
export function findCallouts(blocks) {
  const found = []
  for (let i = 0; i < blocks.length; i++) {
    const open = blocks[i].match(OPENING)
    if (!open) continue
    const rest = blocks[i].slice(open[0].length).trim()
    if (rest.endsWith(CLOSING)) {
      found.push({ type: open[1], start: i, end: i })
      continue
    }
    const close = blocks.findIndex((text, j) => j > i && text.trimEnd().endsWith(CLOSING))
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

/** Every callout in `doc` with the positions of its blocks and markers. */
export function locateCallouts(doc) {
  const blocks = []
  doc.forEach((node, offset) => {
    // 只看段落：程式碼區塊、標題裡示範 `:::tip` 語法的文字不是 callout
    blocks.push({ node, pos: offset, text: node.type.name === 'paragraph' ? node.textContent : '' })
  })
  return findCallouts(blocks.map((b) => b.text)).map(({ type, start, end }) => {
    const first = blocks[start]
    const last = blocks[end]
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
      markerFrom,
      markerTo,
      openHideTo,
      closeFrom,
      closeHideFrom,
      contentEnd,
      openerOnly: first.text.trim().length === openingLength(first.text.trim(), type) && end !== start,
      closerOnly: last.text.trim() === CLOSING && end !== start,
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
    c.blocks.forEach(({ node, pos }, k) => {
      const edges = `${k === 0 ? ' callout-block-first' : ''}${k === c.blocks.length - 1 ? ' callout-block-last' : ''}`
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: `callout-block callout-${c.type}${edges}` }))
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
    }

    // Closing marker `:::`, plus the line break before it.
    const last = c.blocks[c.blocks.length - 1]
    if (touches(c.closeFrom, c.contentEnd)) {
      decorations.push(Decoration.inline(c.closeFrom, c.contentEnd, { class: 'callout-marker callout-marker-close' }))
    } else {
      decorations.push(Decoration.inline(Math.max(c.closeHideFrom, last.pos + 1), c.contentEnd, { class: 'callout-marker callout-marker-hidden' }))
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

export const calloutDecorations = $prose(() => {
  const menu = new TypeMenu()
  return new Plugin({
    key,
    state: {
      init: (_, state) => buildDecorations(state.doc, state.selection),
      apply: (tr, previous, _old, state) =>
        (tr.docChanged || tr.selectionSet ? buildDecorations(state.doc, state.selection) : previous),
    },
    props: {
      decorations: (state) => key.getState(state),
      handleDOMEvents: {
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
