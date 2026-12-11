// 筆記本主題的頁邊（見 index.css 的 sidenote 規則）也給放不下正文寬度的區塊用：
// 標上 .is-wide 的區塊延伸到頁邊。這裡量一個區塊的內容不縮小、不換行時要多寬，
// 閱讀頁（lib/sidenotes.js）和編輯器（Editor/wideBlocks.js）共用同一套量法。

const px = (value) => parseFloat(value) || 0

// 左右內距加框線：內容之外，區塊自己還要佔的寬度
function insetX(el) {
  const s = getComputedStyle(el)
  return px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth)
}

// 只比正文寬一點的內容縮一點留在正文欄裡：縮 13% 以內看不出來，延伸出去的框邊卻只凸出正文欄一小截，
// 既不對齊正文也不對齊頁邊，看起來像排錯
const SHRINK_LIMIT = 1.15
export const outgrowsColumn = (width, column) => width > column * SHRINK_LIMIT

// 只有筆記本主題定義了頁邊的寬度
const themeHasMargin = (root) => getComputedStyle(root).getPropertyValue('--sidenote-width').trim() !== ''

// 正文欄連頁邊至少這麼寬，頁邊才會出現：和 index.css 的 @container reading (min-width: 48rem) 一致
const MARGIN_MIN_COLUMN_REM = 48

// 正文欄最多能分到多寬。寬螢幕上正文欄是頁框格線的第一欄，平常只給到正文寬，
// 能給它的空間是頁框扣掉欄距和右欄；沒有格線時（窄螢幕、不在頁框裡）正文欄就是整個寬度
function columnRoom(root) {
  const frame = root.closest('.page-frame--reading')
  if (!frame) return root.parentElement?.clientWidth ?? 0
  const s = getComputedStyle(frame)
  const inner = frame.clientWidth - px(s.paddingLeft) - px(s.paddingRight)
  if (s.display !== 'grid') return inner
  const otherTracks = s.gridTemplateColumns.split(' ').slice(1).reduce((sum, track) => sum + px(track), 0)
  return inner - px(s.columnGap) - otherTracks
}

// 頁邊真的放得出來：主題有頁邊，而且正文欄加上頁邊之後夠寬。
// 放不出來時標上 .is-wide 也延伸不了，只會讓正文欄白白變寬、整組重新置中
export function marginAvailable(root) {
  if (!themeHasMargin(root)) return false
  const rem = px(getComputedStyle(document.documentElement).fontSize)
  return columnRoom(root) >= MARGIN_MIN_COLUMN_REM * rem
}

// 編輯器在行內節點旁邊插的游標用元素，不算段落的內容
const isEditorFiller = (node) => node.nodeType === Node.ELEMENT_NODE
  && (node.classList.contains('ProseMirror-separator') || node.classList.contains('ProseMirror-trailingBreak'))

// 作者決定了大小或位置的圖：繞排、指定寬度、轉 90 度。照作者的意思放，不延伸
function isPlacedByAuthor(frame) {
  return /jw-img--(wrap-left|wrap-right|r90|r270)\b/.test(frame.className)
    || frame.style.getPropertyValue('--jw-img-width') !== ''
}

// 元素裡唯一的子元素；有文字或不只一個元素時是 null
function onlyChild(el) {
  const parts = [...el.childNodes].filter((n) => !isEditorFiller(n) && !(n.nodeType === Node.TEXT_NODE && !n.textContent.trim()))
  return parts.length === 1 && parts[0].nodeType === Node.ELEMENT_NODE ? parts[0] : null
}

// 整段只放一張圖時回傳那張圖；連結包著的圖也算
export function soleImage(p) {
  if (p.tagName !== 'P') return null
  let node = onlyChild(p)
  if (node?.tagName === 'A') node = onlyChild(node)
  if (!node) return null
  if (node.tagName === 'IMG') return node
  if (!node.matches('.jw-img, .jw-img-inline') || isPlacedByAuthor(node)) return null
  const imgs = node.querySelectorAll('img')
  return imgs.length === 1 && !node.textContent.trim() ? imgs[0] : null
}

// 表格不換行時的寬度：在正文外面放一份複本來量。編輯器的表格歸 ProseMirror 管，
// 不能在它身上改樣式，所以一律量複本。量一次要排一次版，內容和字級沒變就用上次的結果
const tableWidths = new WeakMap()

function tableWidth(table, root) {
  const key = `${getComputedStyle(root).fontSize}|${table.textContent}`
  const cached = tableWidths.get(table)
  if (cached?.key === key) return cached.width
  const width = measureTableCopy(table, root)
  tableWidths.set(table, { key, width })
  return width
}

function measureTableCopy(table, root) {
  const host = document.createElement('div')
  host.className = root.className
  host.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;width:max-content;max-width:none;padding:0;margin:0'
  const copy = table.cloneNode(true)
  copy.style.cssText = 'width:max-content;max-width:none'
  host.append(copy)
  root.parentElement.append(host)
  const width = copy.getBoundingClientRect().width
  host.remove()
  return width
}

// 程式碼不換行：最長那一行文字的寬度。用 Range 量文字本身，和區塊現在有沒有延伸無關
function codeTextWidth(code) {
  const range = document.createRange()
  range.selectNodeContents(code)
  return range.getBoundingClientRect().width
}

// 程式碼不能縮小，放不下就得左右捲動，所以超出正文一點也要延伸；其他內容可以縮一點（見 outgrowsColumn）
export const isCode = (block) => block.matches('.code-block, pre')

// 區塊的內容不縮小、不換行時的寬度，含區塊自己的內距與框線；量不到（圖還沒載入、圖表還沒畫）時是 0。
// root 是正文的最外層元素，量表格時要用它的樣式
export function naturalWidth(block, root = block.parentElement) {
  if (isCode(block)) {
    const pre = block.tagName === 'PRE' ? block : block.querySelector(':scope > pre')
    const code = pre?.querySelector(':scope > code') || pre
    if (!code) return 0
    let inset = 0
    for (let el = code; el && el !== block.parentElement; el = el.parentElement) inset += insetX(el)
    return codeTextWidth(code) + inset
  }
  if (block.matches('.mermaid-block, .mindmap-block')) {
    const svg = block.querySelector('svg')
    const w = svg?.viewBox?.baseVal?.width || 0
    if (!w) return 0
    let inset = 0
    for (let el = svg.parentElement; el && el !== block.parentElement; el = el.parentElement) inset += insetX(el)
    return w + inset
  }
  const table = block.tagName === 'TABLE' ? block : block.matches('.table-wrap') ? block.querySelector(':scope > table') : null
  if (table) return tableWidth(table, root) + (table === block ? 0 : insetX(block))
  const img = soleImage(block)
  if (img) {
    if (!img.naturalWidth) return 0
    let inset = 0
    for (let el = img; el && el !== block; el = el.parentElement) inset += insetX(el)
    return img.naturalWidth + inset
  }
  return 0
}
