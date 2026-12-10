// Margin notes and wide blocks (see the sidenote rules in index.css).
//
// The notebook themes keep a margin beside the text. This pass does two things:
//  1. A block that doesn't fit the text measure gets .is-wide, which lets it
//     reach across the margin instead of scrolling sideways or shrinking: a
//     code block whose longest line doesn't fit, and a table, a lone image or
//     a diagram whose natural width is well over the text (lib/blockWidth.js).
//     Wide blocks get the margin on pages without notes too.
//  2. When the notes are in the margin, they are walked top to bottom and each
//     is pushed down just enough to clear the notes above it and any wide
//     block, so nothing overlaps.
//
// Shifts are written to --sidenote-shift and applied with `translate`, so the
// pass never changes the page's flow and can run again whenever the column
// resizes or late content (images, diagrams) arrives.
import { isCode, marginAvailable, naturalWidth, outgrowsColumn } from './blockWidth'

const GAP_PX = 10
const BLOCKS = '.code-block, pre, .table-wrap, .mermaid-block, .mindmap-block'
// 長頁面有幾百個段落，只有放了圖的才可能需要延伸
const isCandidate = (el) => el.matches(BLOCKS) || (el.tagName === 'P' && el.querySelector('img') !== null)

const px = (value) => parseFloat(value) || 0

const ownNotes = (root) => [...root.querySelectorAll('.sidenote')].filter((n) => !n.closest('.transclusion'))

// 正文的寬度：有頁邊時 root 的右內距就是頁邊
function textWidth(root) {
  const s = getComputedStyle(root)
  return root.clientWidth - px(s.paddingLeft) - px(s.paddingRight)
}

function isWide(block, column, root) {
  const width = naturalWidth(block, root)
  return isCode(block) ? width > column + 1 : outgrowsColumn(width, column)
}

// wide：呼叫端已經標好 .is-wide 的區塊。編輯器會傳入，因為區塊的 class 歸 ProseMirror 管，
// 在這裡寫入會被當成編輯而重畫整個區塊（見 Editor/wideBlocks.js）
export function layoutSidenotes(root, { wide: markedWide } = {}) {
  if (!root) return
  const notes = ownNotes(root)
  const blocks = markedWide ? [] : [...root.children].filter(isCandidate)

  for (const n of notes) n.style.removeProperty('--sidenote-shift')

  // 1. Wide blocks. Every measure is the content's own width, the same
  // whether or not the block already reaches into the margin, so the classes
  // are only written where the answer changed: each change re-lays out the
  // whole page, since the frame widens for the margin (index.css).
  let wide = markedWide ?? []
  if (!markedWide) {
    const column = marginAvailable(root) ? textWidth(root) : null
    wide = column === null ? [] : blocks.filter((b) => isWide(b, column, root))
    for (const b of blocks) b.classList.toggle('is-wide', wide.includes(b))
  }

  const placed = notes.filter((n) => getComputedStyle(n).position === 'absolute')
  if (placed.length === 0) return

  // 2. Read every box first, then write, so the browser lays out once more
  const rootTop = root.getBoundingClientRect().top
  const box = (el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top - rootTop, bottom: r.bottom - rootTop }
  }
  const taken = wide.map(box)
  const wanted = placed.map(box)

  wanted.forEach((b, i) => {
    const height = b.bottom - b.top
    let top = b.top
    let moved = true
    while (moved) {
      moved = false
      for (const o of taken) {
        if (top < o.bottom + GAP_PX && top + height + GAP_PX > o.top) {
          top = o.bottom + GAP_PX
          moved = true
        }
      }
    }
    taken.push({ top, bottom: top + height })
    if (top !== b.top) placed[i].style.setProperty('--sidenote-shift', `${Math.round(top - b.top)}px`)
  })
}
