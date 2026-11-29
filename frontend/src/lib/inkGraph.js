// The 2D "paper" graph: pages are drawn like ink dots in a notebook margin,
// pages that have children as open circles, and titles are written beside
// them in the display hand. Colours come from the active theme, so the graph
// sits on the same dot-grid paper as the rest of the wiki.
//
// All coordinates are world space: react-force-graph-2d has already applied
// the pan/zoom transform. Sizes meant to stay constant on screen are divided
// by `globalScale`.

export function readInk(root = document.documentElement) {
  const style = getComputedStyle(root)
  const read = (name) => style.getPropertyValue(name).trim()
  return {
    ink: read('--color-primary'),
    text: read('--color-text'),
    muted: read('--color-text-secondary'),
    paper: read('--color-bg'),
    marker: read('--marker'),
    font: read('--font-display'),
  }
}

// 8 位數 hex 讓連線半透明；主題色都是 6 位數 hex，其他格式就照原色畫
export function withAlpha(color, alpha) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color
  return color + Math.round(alpha * 255).toString(16).padStart(2, '0')
}

export function inkRadius(node) {
  return 3 + Math.sqrt(node.linkCount || 0) * 1.8
}

// 頁面多時，縮小狀態只標有子頁的頁面，放大到看得清楚才全部寫出來，避免字疊成一團
const LABEL_ALL_SCALE = 1.4

export function drawInkNode(node, ctx, globalScale, ink, { selected = false, labelAll = false } = {}) {
  if (node.x == null || node.y == null) return
  const inv = 1 / Math.max(0.0001, globalScale)
  const r = inkRadius(node)

  if (selected) {
    ctx.fillStyle = ink.marker
    ctx.beginPath()
    ctx.arc(node.x, node.y, r + 6 * inv, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.beginPath()
  ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
  if (node.isStar) {
    ctx.fillStyle = ink.paper
    ctx.fill()
    ctx.lineWidth = 1.75 * inv
    ctx.strokeStyle = ink.ink
    ctx.stroke()
  } else {
    ctx.fillStyle = ink.ink
    ctx.fill()
  }

  if (node.isStar || selected || labelAll || globalScale >= LABEL_ALL_SCALE) {
    ctx.font = `${(node.isStar ? 14 : 12.5) * inv}px ${ink.font}`
    ctx.fillStyle = selected || node.isStar ? ink.text : ink.muted
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillText(node.title, node.x, node.y + r + 4 * inv)
  }
}

export function paintInkPointer(node, color, ctx) {
  if (node.x == null || node.y == null) return
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(node.x, node.y, inkRadius(node) + 2, 0, Math.PI * 2)
  ctx.fill()
}
