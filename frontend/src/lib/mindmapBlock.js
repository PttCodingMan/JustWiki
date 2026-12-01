/**
 * 文章內 ` ```mindmap <layout> ` 區塊的共用約定：閱讀端（markdown.js）與編輯器都靠這裡
 * 判斷哪個 fence 是心智圖、版面是什麼，避免兩邊各寫一套而對不上。
 */
export const MINDMAP_FENCE_LANG = 'mindmap'
export const MINDMAP_LAYOUTS = ['both', 'lr', 'rl', 'brace', 'tree', 'org', 'timeline', 'fishbone', 'radial']
export const DEFAULT_MINDMAP_LAYOUT = 'lr'

export function mindmapLayoutFromMeta(meta) {
  const layout = (meta || '').trim().split(/\s+/)[0]
  return MINDMAP_LAYOUTS.includes(layout) ? layout : DEFAULT_MINDMAP_LAYOUT
}
