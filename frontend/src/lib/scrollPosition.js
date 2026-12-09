// 頁面都在 Layout 的 <main> 裡捲動，不是 window。
// 編輯器與檢視頁的頁首高度不同（標題輸入框、提示列、麵包屑、標籤），所以兩邊用
// 「捲動容器頂端落在正文的哪個比例」對應位置，而不是沿用像素。

export function readBodyRatio(body) {
  const scroller = body.closest('main')
  if (!scroller) return 0
  const rect = body.getBoundingClientRect()
  if (!rect.height) return 0
  const offset = scroller.getBoundingClientRect().top - rect.top
  return Math.min(1, Math.max(0, offset / rect.height))
}

// 檢視頁與編輯頁的正文容器都標上 data-reading-body，頁面以外的快捷鍵也量得到
export function readReadingRatio() {
  const body = document.querySelector('[data-reading-body]')
  return body ? readBodyRatio(body) : 0
}

export function scrollToBodyRatio(body, ratio) {
  const scroller = body.closest('main')
  if (!scroller) return
  // 還沒捲進正文時讀者看的是頁首，檢視頁也從頂端開始
  if (ratio <= 0) {
    scroller.scrollTop = 0
    return
  }
  const rect = body.getBoundingClientRect()
  // 捲動位置只到整數像素，直接累加會一直被捨去，來回切換久了會往上漂
  scroller.scrollTop = Math.round(scroller.scrollTop + rect.top - scroller.getBoundingClientRect().top + ratio * rect.height)
}

const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown']

// Diagrams, transclusions and images finish rendering after the jump and push
// the content down, and scroll anchoring doesn't undo that inside our <main>
// scroller, so re-align on every size change until the reader takes over.
// 頁面進場動畫帶 translateY，動畫中量到的位置會偏一點，動畫結束後再對齊一次，
// 否則編輯、儲存來回切換時位置會一點一點往下漂。
export function holdScroll(root, realign) {
  const observer = new ResizeObserver(realign)
  const release = () => {
    observer.disconnect()
    window.removeEventListener('animationend', realign)
    READER_INPUT.forEach((type) => window.removeEventListener(type, release, true))
  }
  realign()
  observer.observe(root)
  window.addEventListener('animationend', realign)
  READER_INPUT.forEach((type) => window.addEventListener(type, release, { capture: true, passive: true }))
  return release
}
