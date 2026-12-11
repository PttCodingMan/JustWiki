// 編輯器（Milkdown / ProseMirror）很大，拆成另外的檔案，只有編輯與新增頁面才下載。
// 路由和編輯按鈕共用同一個載入函式：按鈕一被指到或聚焦就先開始下載，按下去時多半已經好了。
export const loadPageEdit = () => import('../pages/PageEdit')
export const loadNewPage = () => import('../pages/NewPage')

// 檢視頁登記「開啟編輯器」的動作，Ctrl+E 也走同一條路，編輯按鈕才會一樣顯示正在開啟
let opener = null

export function provideEditorOpener(open) {
  opener = open
  return () => {
    if (opener === open) opener = null
  }
}

export function openEditor() {
  if (!opener) return false
  opener()
  return true
}
