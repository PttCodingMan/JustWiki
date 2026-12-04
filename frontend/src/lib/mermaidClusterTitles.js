const SVG_NS = 'http://www.w3.org/2000/svg'
const BACKING_PAD_X = 6
// 從框線下方 1px 開始鋪底，避免蓋掉子圖頂端框線的下半部
const BACKING_INSET_TOP = 1

/**
 * ELK 把子圖標題固定放在框內頂端，而 Mermaid 先畫子圖、後畫連線，從上方連進
 * 子圖的線會直接壓過標題文字；layout-elk 沒有可調的選項（1.0 版也一樣）。
 * 這裡把標題移到連線之上，並在字後面墊一塊與該子圖同色的底，讓線看起來從
 * 標題後面經過，和連線標籤的處理一致。
 */
export function liftClusterTitles(svg) {
  for (const root of svg.querySelectorAll('g.root')) {
    const clusters = root.querySelector(':scope > g.clusters')
    const labels = clusters ? [...clusters.querySelectorAll('.cluster-label')] : []
    if (labels.length === 0) continue

    const layer = document.createElementNS(SVG_NS, 'g')
    layer.setAttribute('class', 'cluster-titles')
    for (const label of labels) layer.appendChild(liftTitle(label, clusters))
    root.insertBefore(layer, root.querySelector(':scope > g.nodes'))
  }
}

function liftTitle(label, clusters) {
  const title = document.createElementNS(SVG_NS, 'g')
  title.setAttribute('class', 'cluster-title')
  const inherited = ancestorTransforms(label, clusters)
  if (inherited) title.setAttribute('transform', inherited)

  const backing = titleBacking(label)
  if (backing) title.appendChild(backing)
  title.appendChild(label)
  return title
}

function ancestorTransforms(label, clusters) {
  const transforms = []
  for (let el = label.parentNode; el && el !== clusters; el = el.parentNode) {
    const transform = el.getAttribute('transform')
    if (transform) transforms.unshift(transform)
  }
  if (clusters.getAttribute('transform')) transforms.unshift(clusters.getAttribute('transform'))
  return transforms.join(' ')
}

function titleBacking(label) {
  const frame = label.parentNode.querySelector(':scope > rect')
  const box = label.querySelector('foreignObject')
  const fill = frame && clusterFill(frame)
  if (!box || !fill || fill === 'none') return null

  const width = Number(box.getAttribute('width')) || 0
  const height = Number(box.getAttribute('height')) || 0
  const rect = document.createElementNS(SVG_NS, 'rect')
  rect.setAttribute('class', 'cluster-title-backing')
  rect.setAttribute('x', String(-BACKING_PAD_X))
  rect.setAttribute('y', String(BACKING_INSET_TOP))
  rect.setAttribute('width', String(width + BACKING_PAD_X * 2))
  rect.setAttribute('height', String(Math.max(0, height - BACKING_INSET_TOP)))
  rect.setAttribute('rx', '4')
  rect.setAttribute('fill', fill)
  if (label.getAttribute('transform')) rect.setAttribute('transform', label.getAttribute('transform'))
  return rect
}

// 子圖底色來自主題樣式表或 `style 子圖 fill:…`，只有算繪後的樣式兩種都拿得到
function clusterFill(frame) {
  return getComputedStyle(frame).fill || frame.style.fill || frame.getAttribute('fill')
}
