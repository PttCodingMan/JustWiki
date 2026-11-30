// 在 React 與樣式表載入前套用主題與字型，避免深色使用者先看到一閃而過的亮色頁面。
// CSP 只允許同源腳本，所以這段不能內嵌在 index.html。
// 預設主題要和 src/store/useTheme.js 的 DEFAULT_LIGHT_THEME / DEFAULT_DARK_THEME 一致。
(function () {
  // 一次性轉換：已下架的舊主題依原本亮暗改成 Plain，寫回 localStorage 後就不再出現舊名稱
  var RETIRED = {
    light: 'plain', lavender: 'plain', rose: 'plain', sand: 'plain',
    dark: 'plain-dark', forest: 'plain-dark', ocean: 'plain-dark', sunset: 'plain-dark', nord: 'plain-dark',
  }
  var root = document.documentElement
  try {
    var saved = localStorage.getItem('theme')
    var font = localStorage.getItem('font')
    if (saved && RETIRED[saved]) {
      saved = RETIRED[saved]
      localStorage.setItem('theme', saved)
      localStorage.setItem('theme-dark', saved === 'plain-dark' ? '1' : '0')
    }
    if (saved) {
      root.setAttribute('data-theme', saved)
      root.classList.toggle('dark', localStorage.getItem('theme-dark') === '1')
    } else {
      var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      root.setAttribute('data-theme', prefersDark ? 'lamplight' : 'journal')
      root.classList.toggle('dark', !!prefersDark)
    }
    if (font) root.setAttribute('data-font', font)
  } catch {
    // 隱私模式下 localStorage 可能丟例外；交給 React 端的 useTheme.init() 處理
  }
})()
