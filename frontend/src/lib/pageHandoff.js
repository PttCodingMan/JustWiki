// 檢視頁和編輯頁互相切換時，把手上的頁面交給下一頁直接畫出來，背景再重新抓，
// 畫面才不會在等請求時變成骨架。資料留在記憶體，history state 只放編號：
// 內文可能大到超過瀏覽器對 history state 的上限，重新整理後也不該拿到舊資料。
let handed = null
let lastId = 0
let shown = null

export function handOffPage(snapshot) {
  lastId += 1
  handed = { id: lastId, snapshot }
  return lastId
}

export function receivePage(id, slug) {
  return handed && handed.id === id && handed.snapshot.page?.slug === slug ? handed.snapshot : null
}

// 檢視頁、編輯頁登記自己手上的頁面，在頁面外的快捷鍵切換時也交得出去
export function showPage(getSnapshot) {
  shown = getSnapshot
  return () => {
    if (shown === getSnapshot) shown = null
  }
}

export function handOffShownPage(slug) {
  const snapshot = shown?.()
  return snapshot?.page?.slug === slug ? handOffPage(snapshot) : undefined
}
