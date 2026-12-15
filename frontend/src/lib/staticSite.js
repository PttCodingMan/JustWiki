// 發布成靜態網站時，每個 HTML 入口都帶著 <meta name="justwiki-static" content="<站台路徑>">
// （backend/app/static_site/snapshot.py 寫入）。前端在執行時看這個標籤決定是不是靜態網站、
// 放在哪個路徑底下，所以 Docker image 裡的同一份建置結果可以直接拿去發布，不用為靜態網站另外建置。
const meta = typeof document === 'undefined' ? null : document.querySelector('meta[name="justwiki-static"]')

export const IS_STATIC = meta !== null
export const BASE = meta?.getAttribute('content') || '/'

const SITE_RELATIVE = /^\/(?!\/)/

// 內容裡的站內連結都寫成 `/page/<slug>`；站台在子路徑時，瀏覽器要看到加上那個路徑的網址。
// 已經在站台路徑底下的不再加：staticApi.js 先把內容裡的 /api/media/ 改好了
export function withBase(href) {
  if (BASE === '/' || !SITE_RELATIVE.test(href) || href.startsWith(BASE)) return href
  return BASE + href.slice(1)
}

// React Router 的 basename 會自己加上站台路徑，交給 navigate 前要拿掉
export function withoutBase(href) {
  return BASE !== '/' && href.startsWith(BASE) ? `/${href.slice(BASE.length)}` : href
}
