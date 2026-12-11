// 頁面都在 Layout 的 <main> 裡捲動，不是 window。
// 檢視頁與編輯頁的正文由兩套程式排版（markdown-it 與 Milkdown），整體很接近，但表格、行內程式碼等
// 地方仍有幾像素的差，越往下累積越多；所以不對應像素，而是記下視窗頂端附近的幾段文字，
// 換頁後把同一段文字放回同一個高度。都找不到時才退回「正文頂端往下幾像素」。

const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6'
// 視窗頂端那一段可能在另一邊找不到（例如提示框的段落在編輯器裡多了 `:::` 標記），多記幾段備用
const ANCHOR_BLOCKS = 6

const textKey = (el) => el.textContent.trim().slice(0, 80)

// 編輯頁在 Milkdown 建好前，正文裡同時有頂替用的靜態內文和還看不見的編輯器；只對看得見的那一份
const isShown = (el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true

function textBlocks(body) {
  return [...body.querySelectorAll(TEXT_BLOCKS)].filter((el) => textKey(el) && isShown(el))
}

// 檢視頁與編輯頁的正文容器都標上 data-reading-body，頁面以外的快捷鍵也量得到
export function readReadingAnchor() {
  const body = document.querySelector('[data-reading-body]')
  const scroller = body?.closest('main')
  if (!scroller) return { offset: 0, blocks: [] }
  const viewTop = scroller.getBoundingClientRect().top
  const offset = viewTop - body.getBoundingClientRect().top
  const all = textBlocks(body)
  const seen = new Map()
  const blocks = []
  for (const el of all) {
    const key = textKey(el)
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    const top = el.getBoundingClientRect().top
    if (el.getBoundingClientRect().bottom <= viewTop) continue
    blocks.push({ key, nth, delta: viewTop - top })
    if (blocks.length === ANCHOR_BLOCKS) break
  }
  return { offset, blocks }
}

function findBlock(body, { key, nth }) {
  let count = 0
  for (const el of textBlocks(body)) {
    if (textKey(el) !== key) continue
    if (count === nth) return el
    count += 1
  }
  return null
}

export function scrollToReadingAnchor(body, anchor) {
  const scroller = body.closest('main')
  if (!scroller) return
  const viewTop = scroller.getBoundingClientRect().top
  // 還沒捲進正文時看的是頁首，兩邊的頁首一樣高，照正文頂端對齊即可
  const target = anchor.offset > 0
    ? anchor.blocks.map((b) => [findBlock(body, b), b.delta]).find(([el]) => el)
    : null
  const top = target ? target[0].getBoundingClientRect().top + target[1] : body.getBoundingClientRect().top + anchor.offset
  // 捲動位置只到整數像素，直接累加會一直被捨去，來回切換久了會往上漂
  scroller.scrollTop = Math.round(scroller.scrollTop + top - viewTop)
}

const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown']

// Diagrams, transclusions and images finish rendering after the jump and push
// the content down, and scroll anchoring doesn't undo that inside our <main>
// scroller, so re-align on every size change until the reader takes over.
// 頁面進場動畫帶 translateY，動畫中量到的位置會偏一點，動畫結束後再對齊一次，
// 否則編輯、儲存來回切換時位置會一點一點往下漂。
export function holdScroll(root, realign) {
  const observer = new ResizeObserver(realign)
  // 編輯器建好、換掉頂替的靜態內文時，正文高度不一定改變；內容一換就在下一次繪製前對齊
  let frame = 0
  const mutations = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; realign() })
  })
  const release = () => {
    observer.disconnect()
    mutations.disconnect()
    cancelAnimationFrame(frame)
    window.removeEventListener('animationend', realign)
    READER_INPUT.forEach((type) => window.removeEventListener(type, release, true))
  }
  realign()
  observer.observe(root)
  mutations.observe(root, { childList: true, subtree: true })
  window.addEventListener('animationend', realign)
  READER_INPUT.forEach((type) => window.addEventListener(type, release, { capture: true, passive: true }))
  return release
}
