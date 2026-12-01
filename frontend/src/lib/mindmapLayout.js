/**
 * Mindmap layout strategies for ```mindmap blocks.
 *
 * Input:   `{ text, image, children: [...] }` tree produced by `renderMindmap`.
 * Output:  `{ nodes, edges, markers, viewBox }` that `MindmapView` turns into
 *          JSX SVG. `markers` are dots (timeline events on the axis).
 *
 * Layout strategies exposed via `layoutMindmap(tree, { layout })`:
 *
 *   - `'lr'` (default, XMind logic-chart style): root on the left, children
 *     stacked vertically on the right. Per-depth widths are equalized so all
 *     blocks at the same level read as equal-width.
 *   - `'rl'`: mirror of LR — root on the right, children spread to the left.
 *     Geometrically the same walker as LR with x-axis sign flipped, then
 *     translated so the bbox lives in positive viewBox coordinates.
 *   - `'both'` (XMind mind map): root in the middle, first-level branches
 *     split between an LR right side and a mirrored left side.
 *   - `'tree'` (XMind tree chart): one node per row in outline order, each
 *     depth indented from its parent like a file explorer.
 *   - `'org'` (XMind org chart): root on top, one row per depth, each parent
 *     centered over its children.
 *   - `'brace'` (XMind brace map): placed like LR, but each parent reaches
 *     its children through one `{` spanning them instead of one edge each.
 *   - `'timeline'` (XMind timeline): root on the left of a horizontal axis,
 *     first-level events alternating above / below it in source order, each
 *     event's outline growing away from the axis like a tree chart.
 *   - `'fishbone'` (XMind fishbone): root as the head on the right of a
 *     spine; first-level big bones slant away from it alternately above and
 *     below; second-level small bones hang off them on horizontal lines, and
 *     deeper levels sit under their small bone like a tree chart.
 *   - `'radial'`: subtree-local radial / "Gource-style". Each parent is the
 *     center of its own children's fan-out — non-root nodes spread their
 *     descendants in the angular slice that points outward from the
 *     grandparent, so deep subtrees form their own little starbursts instead
 *     of every depth collapsing onto a shared ring. Angle budget per child
 *     follows the tangential room its leaves need in the direction they
 *     land, clamped at MIN_ANGLE.
 *
 * `viewBox` is computed from the union bbox of all node rects after layout
 * runs, then translated to (0,0) — every strategy goes through the same
 * post-pass so there is no "assumed origin" coupling between layout and the
 * SVG renderer.
 */

import { MINDMAP_LAYOUTS } from './mindmapBlock'

const FONT_SIZE = 13
const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

export const LAYOUT = Object.freeze({
  NODE_H: 28,
  PAD_X: 14,
  PAD_Y: 6,
  GAP_Y: 10,
  RANK_GAP: 48,
  PAD_L: 20,
  PAD_R: 20,
  PAD_T: 16,
  PAD_B: 16,
  CORNER_R: 6,
  IMG_SIZE: 48,
  IMG_GAP: 8,
  // Long labels wrap instead of being cut off: MAX_TEXT_W is the widest a
  // node's text block may get before wrapping, LINE_H the line box height.
  // LINE_H * 1 + PAD_Y * 2 === NODE_H, so single-line nodes keep their
  // original 28px height.
  MAX_TEXT_W: 220,
  LINE_H: 16,
  FONT_SIZE,
  FONT_FAMILY,
  FONT: `${FONT_SIZE}px ${FONT_FAMILY}`,
  AVG_CHAR_PX: 7.5,
  CJK_CHAR_PX: 14,
  MEASURE_CACHE_MAX: 2000,
  // Radial-only knobs.
  RING_GAP: 56,
  // Minimum angular slice each radial node is allowed to occupy. Below this
  // the leaf-based quota would compress labels to illegible widths; the
  // clamp lets the renderer stay readable at the cost of asymmetric layout
  // when one subtree dominates leaf count.
  MIN_ANGLE: 0.05,
  RADIAL_PAD: 24,
  // Tree chart: how far each depth is indented from its parent's left edge.
  // The edge trunk drops from half that distance, so the stub into the child
  // is TREE_INDENT / 2 long.
  TREE_INDENT: 28,
  // Org chart: horizontal gap between sibling subtrees, vertical gap between
  // rows. Edges turn on a bus at half ORG_RANK_GAP.
  ORG_GAP_X: 16,
  ORG_RANK_GAP: 40,
  // Brace map: the brace's ends sit BRACE_GAP left of the children, its tip
  // BRACE_W further left; BRACE_R rounds its four bends.
  BRACE_GAP: 8,
  BRACE_W: 16,
  BRACE_R: 8,
  // Timeline: events start TIMELINE_STEM off the axis; consecutive events
  // step at least TIMELINE_STEP along it, and same-side events keep
  // TIMELINE_GAP between their outlines. MARKER_R is the axis dot radius.
  TIMELINE_STEM: 24,
  TIMELINE_STEP: 48,
  TIMELINE_GAP: 24,
  MARKER_R: 4,
  // Fishbone: a big bone moves FISH_RUN px left for every px it reaches away
  // from the spine (about 60°). Its first small bone sits FISH_ROW_START off
  // the spine, each small-bone line is at least FISH_LEN long, a bone with no
  // small bones still reaches FISH_BONE_MIN. Bones step at least FISH_STEP
  // along the spine and keep FISH_GAP from the head and from the previous
  // bone on their side.
  FISH_RUN: 0.6,
  FISH_ROW_START: 16,
  FISH_LEN: 16,
  FISH_BONE_MIN: 40,
  FISH_STEP: 48,
  FISH_GAP: 24,
  // Trunk lines (timeline axis, fishbone spine) end in an open arrowhead
  // ARROW_L long and 2 × ARROW_W wide; the timeline axis runs AXIS_TAIL past
  // the last node so the arrow has room.
  ARROW_L: 9,
  ARROW_W: 5,
  AXIS_TAIL: 14,
})

// -----------------------------------------------------------------------------
// Text measurement
// -----------------------------------------------------------------------------

const measureCache = new Map()
let measureCtx = null
let measureCtxTried = false

function getMeasureCtx() {
  if (measureCtxTried) return measureCtx
  measureCtxTried = true
  if (typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext && canvas.getContext('2d')
    if (!ctx || typeof ctx.measureText !== 'function') return null
    measureCtx = ctx
    return ctx
  } catch {
    return null
  }
}

function isWideChar(code) {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  )
}

function fallbackTextWidth(text) {
  let w = 0
  for (let i = 0; i < text.length; i++) {
    w += isWideChar(text.charCodeAt(i)) ? LAYOUT.CJK_CHAR_PX : LAYOUT.AVG_CHAR_PX
  }
  return w
}

export function measureText(text, font = LAYOUT.FONT) {
  if (!text) return 0
  const key = `${font}\n${text}`
  const cached = measureCache.get(key)
  if (cached !== undefined) return cached
  const ctx = getMeasureCtx()
  let width
  if (ctx) {
    ctx.font = font
    const measured = ctx.measureText(text).width
    width = measured > 0 ? measured : fallbackTextWidth(text)
  } else {
    width = fallbackTextWidth(text)
  }
  if (measureCache.size >= LAYOUT.MEASURE_CACHE_MAX) measureCache.clear()
  measureCache.set(key, width)
  return width
}

function sumWidth(text, font) {
  let w = 0
  for (const ch of text) w += measureText(ch, font)
  return w
}

/**
 * Greedy word/character wrap so long node labels become a taller box instead
 * of being truncated. Latin text breaks at the last space on the line; CJK
 * breaks anywhere (no spaces to break on).
 * ponytail: a single word longer than maxW overflows its line rather than
 * being hyphenated — add mid-word breaking if that ever shows up for real.
 */
export function wrapText(text, maxW = LAYOUT.MAX_TEXT_W, font = LAYOUT.FONT) {
  if (!text) return []
  if (measureText(text, font) <= maxW) return [text]
  const lines = []
  let line = ''
  let w = 0
  for (const ch of text) {
    const cw = measureText(ch, font)
    if (line && w + cw > maxW) {
      const sp = line.lastIndexOf(' ')
      if (sp > 0 && !isWideChar(ch.charCodeAt(0))) {
        lines.push(line.slice(0, sp))
        line = line.slice(sp + 1)
      } else {
        lines.push(line)
        line = ''
      }
      w = sumWidth(line, font)
    }
    line += ch
    w += cw
  }
  if (line) lines.push(line)
  return lines
}

export function clearMeasureCache() {
  measureCache.clear()
}

export function _resetMeasureCacheForTests() {
  clearMeasureCache()
  measureCtx = null
  measureCtxTried = false
}

// -----------------------------------------------------------------------------
// Edge paths
// -----------------------------------------------------------------------------

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

/**
 * Orthogonal rounded-elbow path from `(x0,y0)` to `(x1,y1)` bending once at
 * mid-x. Used by LR and RL — both flow horizontally so the elbow always sits
 * on a vertical x-axis seam. Falls back to a straight line when endpoints
 * sit on the same row. `radius` is clamped so the arc never overshoots its
 * segment.
 */
export function buildOrthogonalEdge(x0, y0, x1, y1, radius) {
  if (y0 === y1) return `M${fmt(x0)},${fmt(y0)} L${fmt(x1)},${fmt(y1)}`
  const mx = (x0 + x1) / 2
  const sign = y1 > y0 ? 1 : -1
  const hSign = x1 > x0 ? 1 : -1
  const r = Math.max(
    0,
    Math.min(radius, Math.abs(mx - x0), Math.abs(mx - x1), Math.abs(y1 - y0) / 2),
  )
  return [
    `M${fmt(x0)},${fmt(y0)}`,
    `L${fmt(mx - hSign * r)},${fmt(y0)}`,
    `Q${fmt(mx)},${fmt(y0)} ${fmt(mx)},${fmt(y0 + sign * r)}`,
    `L${fmt(mx)},${fmt(y1 - sign * r)}`,
    `Q${fmt(mx)},${fmt(y1)} ${fmt(mx + hSign * r)},${fmt(y1)}`,
    `L${fmt(x1)},${fmt(y1)}`,
  ].join(' ')
}

// Backwards-compat alias — same signature, same output. Kept so existing
// callers / tests using `buildEdgePath` keep working until they migrate.
export const buildEdgePath = buildOrthogonalEdge

/**
 * Quadratic Bezier from a parent's edge point to a child's edge point in
 * radial layout. Control point sits between the two endpoints at radius
 * `(rParent + rChild) / 2`, which keeps the curve following the radial
 * direction rather than bowing perpendicular to it.
 *
 * `origin` is the position the radial center (r=0, the root) lives at in
 * the same coordinate system as `from`/`to`. After `layoutRadial`'s bbox
 * translation, that's not (0,0) anymore — without `origin`, the curve
 * bows toward the SVG corner instead of the actual root.
 */
export function buildRadialEdge(from, to, origin = { x: 0, y: 0 }) {
  const midR = (from.r + to.r) / 2
  // When the parent is at the radial origin its `angle` is meaningless
  // (any direction is "outward"). Use the child's angle directly so
  // root → leaf edges degenerate to a clean radial straight line instead
  // of bowing off-axis.
  const midA = from.r === 0 ? to.angle : (from.angle + to.angle) / 2
  const cx = origin.x + midR * Math.cos(midA)
  const cy = origin.y + midR * Math.sin(midA)
  return `M${fmt(from.x)},${fmt(from.y)} Q${fmt(cx)},${fmt(cy)} ${fmt(to.x)},${fmt(to.y)}`
}

// -----------------------------------------------------------------------------
// Shared helpers
// -----------------------------------------------------------------------------

function naturalContentDims(node, font) {
  const lines = wrapText(node.text || '', LAYOUT.MAX_TEXT_W, font)
  const textW = lines.length > 0 ? Math.ceil(Math.max(...lines.map((l) => measureText(l, font)))) : 0
  const textH = lines.length * LAYOUT.LINE_H
  const hasImage = !!node.image
  let inner = textW
  if (hasImage) {
    inner = textW > 0 ? LAYOUT.IMG_SIZE + LAYOUT.IMG_GAP + textW : LAYOUT.IMG_SIZE
  }
  const rectW = inner + LAYOUT.PAD_X * 2
  const contentH = hasImage ? Math.max(LAYOUT.IMG_SIZE, textH) : textH
  const rectH = Math.max(LAYOUT.NODE_H, contentH + LAYOUT.PAD_Y * 2)
  return { lines, textW, rectW, rectH }
}

/**
 * Flush sibling heights to the tallest single-line/image sibling. Wrapped
 * (multi-line) children are excluded on both sides: they keep their own
 * taller box, and they don't force every sibling to match it.
 */
function equalizeChildHeights(children) {
  const flushable = children.filter((c) => c.lines.length <= 1)
  if (flushable.length === 0) return
  let maxH = 0
  for (const c of flushable) if (c.rectH > maxH) maxH = c.rectH
  for (const c of flushable) c.rectH = maxH
}

function annotate(node, depth, parentId, out, nextId) {
  node._id = nextId.n++
  node._depth = depth
  node._parentId = parentId
  out.push(node)
  for (const c of node.children) annotate(c, depth + 1, node._id, out, nextId)
}

function cloneTree(node) {
  return {
    text: node.text,
    image: node.image || null,
    children: node.children.map(cloneTree),
  }
}

function measureRectsAndEqualizeChildHeights(node, font) {
  const dims = naturalContentDims(node, font)
  node.lines = dims.lines
  node.textW = dims.textW
  node.rectW = dims.rectW
  node.rectH = dims.rectH
  for (const c of node.children) measureRectsAndEqualizeChildHeights(c, font)
  equalizeChildHeights(node.children)
  node.subtreeH =
    node.children.length === 0
      ? node.rectH
      : node.children.reduce((s, c) => s + c.subtreeH, 0) +
        LAYOUT.GAP_Y * (node.children.length - 1)
}

function unionBboxOfNodes(nodes) {
  if (nodes.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    if (n.x - n.w / 2 < minX) minX = n.x - n.w / 2
    if (n.y - n.h / 2 < minY) minY = n.y - n.h / 2
    if (n.x + n.w / 2 > maxX) maxX = n.x + n.w / 2
    if (n.y + n.h / 2 > maxY) maxY = n.y + n.h / 2
  }
  return { minX, minY, maxX, maxY }
}

/**
 * Translate every node by `(dx, dy)` so that downstream consumers (viewBox
 * starting at (0,0), edge endpoints) all share the same origin convention.
 */
function translateNodes(nodes, dx, dy) {
  for (const n of nodes) {
    n.x += dx
    n.y += dy
  }
}

// -----------------------------------------------------------------------------
// Orthogonal layout (LR / RL)
// -----------------------------------------------------------------------------

function prepareTree(tree, font) {
  const root = cloneTree(tree)
  const flat = []
  annotate(root, 0, null, flat, { n: 0 })
  measureRectsAndEqualizeChildHeights(root, font)
  return { root, flat }
}

function toLayoutNode(n) {
  return {
    id: n._id,
    depth: n._depth,
    text: n.text,
    lines: n.lines,
    image: n.image || null,
    textW: n.textW,
    x: n.x,
    y: n.y,
    w: n.rectW,
    h: n.rectH,
  }
}

const noMarkers = () => []

/**
 * Turn the positioned internal nodes into the public `{ nodes, edges,
 * markers, viewBox }` shape: translate so the bbox top-left lands at
 * (PAD_L, PAD_T), then let `buildEdges(nodes, flat)` / `buildMarkers` draw
 * on the final coordinates. `nodes[i]` corresponds to `flat[i]`.
 */
function finishLayout(flat, buildEdges, buildMarkers = noMarkers) {
  const nodes = flat.map(toLayoutNode)
  const bbox = unionBboxOfNodes(nodes)
  translateNodes(nodes, LAYOUT.PAD_L - bbox.minX, LAYOUT.PAD_T - bbox.minY)
  const finalBbox = unionBboxOfNodes(nodes)
  return {
    nodes,
    edges: buildEdges(nodes, flat),
    markers: buildMarkers(nodes, flat),
    viewBox: [0, 0, finalBbox.maxX + LAYOUT.PAD_R, finalBbox.maxY + LAYOUT.PAD_B],
  }
}

function parentChildPairs(nodes, flat) {
  return flat
    .filter((n) => n._parentId !== null)
    .map((n) => ({ parent: nodes[n._parentId], child: nodes[n._id] }))
}

function stackHeight(children) {
  if (children.length === 0) return 0
  return children.reduce((s, c) => s + c.subtreeH, 0) + LAYOUT.GAP_Y * (children.length - 1)
}

function positionY(node, topY) {
  node.y = topY + node.subtreeH / 2
  let cursor = topY
  for (const c of node.children) {
    positionY(c, cursor)
    cursor += c.subtreeH + LAYOUT.GAP_Y
  }
}

function collectDescendants(children, out = []) {
  for (const c of children) {
    out.push(c)
    collectDescendants(c.children, out)
  }
  return out
}

/**
 * Place `children` (and their subtrees) to the right of `root`, which sits at
 * x = 0. Widths are equalized per depth among the root and these subtrees
 * only. Returns the placed nodes, root included.
 */
function placeRightward(root, children) {
  root.y = (children.length === 0 ? root.rectH : stackHeight(children)) / 2
  let cursor = 0
  for (const c of children) {
    positionY(c, cursor)
    cursor += c.subtreeH + LAYOUT.GAP_Y
  }

  const placed = [root, ...collectDescendants(children)]
  const colMaxW = []
  for (const n of placed) {
    const d = n._depth
    if (colMaxW[d] === undefined || n.rectW > colMaxW[d]) colMaxW[d] = n.rectW
  }
  for (const n of placed) n.rectW = colMaxW[n._depth]
  const colCenterX = [0]
  for (let d = 1; d < colMaxW.length; d++) {
    colCenterX[d] = colCenterX[d - 1] + colMaxW[d - 1] / 2 + LAYOUT.RANK_GAP + colMaxW[d] / 2
  }
  for (const n of placed) n.x = colCenterX[n._depth]
  return placed
}

/**
 * Elbow connectors anchored at the facing sides: a child right of its parent
 * links parent-right → child-left, a child on the left the mirror. That one
 * rule covers LR, RL and maps with branches on both sides.
 */
function orthogonalEdges(nodes, flat) {
  return parentChildPairs(nodes, flat).map(({ parent, child }) => {
    const dir = child.x > parent.x ? 1 : -1
    return {
      id: `e${parent.id}-${child.id}`,
      fromId: parent.id,
      toId: child.id,
      d: buildOrthogonalEdge(
        parent.x + (dir * parent.w) / 2,
        parent.y,
        child.x - (dir * child.w) / 2,
        child.y,
        LAYOUT.CORNER_R,
      ),
    }
  })
}

/**
 * LR / RL layout. Internally always lays out left-to-right; `'rl'` mirrors x
 * so the root ends up on the right.
 */
function layoutLogic(tree, font, dir) {
  const { root, flat } = prepareTree(tree, font)
  placeRightward(root, root.children)
  if (dir === 'rl') for (const n of flat) n.x = -n.x
  return finishLayout(flat, orthogonalEdges)
}

// 右側放前 k 個分支，左側放其餘的；取兩側高度最接近的 k，同樣接近時讓右側多放一點（同 XMind）
function bothSidesSplit(children) {
  let best = 1
  let bestDiff = Infinity
  for (let k = 1; k <= children.length; k++) {
    const diff = Math.abs(stackHeight(children.slice(0, k)) - stackHeight(children.slice(k)))
    if (diff <= bestDiff) {
      best = k
      bestDiff = diff
    }
  }
  return best
}

/**
 * XMind's default mind map: root in the middle, first-level branches split
 * between a right side and a left side, each laid out like LR (left side
 * mirrored) and aligned on the root.
 */
function layoutBothSides(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  const k = bothSidesSplit(root.children)
  placeRightward(root, root.children.slice(0, k))
  const rootY = root.y
  const left = placeRightward(root, root.children.slice(k))
  const dy = rootY - root.y
  for (const n of left) {
    n.x = -n.x
    n.y += dy
  }
  root.x = 0
  return finishLayout(flat, orthogonalEdges)
}

/**
 * Trunk running vertically from `(x0, y0)` under (or above) the parent,
 * turning with a rounded corner into the child's left edge at `(x1, y1)`.
 */
export function buildTreeEdge(x0, y0, x1, y1, radius) {
  const sign = y1 > y0 ? 1 : -1
  const r = Math.max(0, Math.min(radius, x1 - x0, Math.abs(y1 - y0)))
  return [
    `M${fmt(x0)},${fmt(y0)}`,
    `L${fmt(x0)},${fmt(y1 - sign * r)}`,
    `Q${fmt(x0)},${fmt(y1)} ${fmt(x0 + r)},${fmt(y1)}`,
    `L${fmt(x1)},${fmt(y1)}`,
  ].join(' ')
}

// 子節點在父節點下方時樹幹從父節點底部往下，在上方（時間軸上半部）時從頂部往上
function treeEdge(parent, child) {
  const below = child.y > parent.y
  return {
    id: `e${parent.id}-${child.id}`,
    fromId: parent.id,
    toId: child.id,
    d: buildTreeEdge(
      parent.x - parent.w / 2 + LAYOUT.TREE_INDENT / 2,
      parent.y + ((below ? 1 : -1) * parent.h) / 2,
      child.x - child.w / 2,
      child.y,
      LAYOUT.CORNER_R,
    ),
  }
}

function treeEdges(nodes, flat) {
  return parentChildPairs(nodes, flat).map(({ parent, child }) => treeEdge(parent, child))
}

/**
 * Lay `node` and its descendants out as a tree chart in a block whose
 * top-left is (0, 0): one row per node in outline (pre-order) order, each
 * depth indented TREE_INDENT from its parent.
 */
function placeTreeBlock(node) {
  const members = [node, ...collectDescendants(node.children)]
  let cursor = 0
  let width = 0
  for (const n of members) {
    const indent = (n._depth - node._depth) * LAYOUT.TREE_INDENT
    n.x = indent + n.rectW / 2
    n.y = cursor + n.rectH / 2
    cursor += n.rectH + LAYOUT.GAP_Y
    width = Math.max(width, indent + n.rectW)
  }
  return { members, width, height: cursor - LAYOUT.GAP_Y }
}

function layoutTreeChart(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  placeTreeBlock(root)
  return finishLayout(flat, treeEdges)
}

/**
 * Rounded elbow from a parent's bottom `(x0, y0)` to a child's top `(x1, y1)`,
 * running horizontally along `busY`. Siblings share the bus, so together they
 * read as one connector forking down. Straight drop when x matches.
 */
export function buildVerticalEdge(x0, y0, x1, y1, busY, radius) {
  if (x0 === x1) return `M${fmt(x0)},${fmt(y0)} L${fmt(x1)},${fmt(y1)}`
  const sign = x1 > x0 ? 1 : -1
  const r = Math.max(0, Math.min(radius, Math.abs(x1 - x0) / 2, busY - y0, y1 - busY))
  return [
    `M${fmt(x0)},${fmt(y0)}`,
    `L${fmt(x0)},${fmt(busY - r)}`,
    `Q${fmt(x0)},${fmt(busY)} ${fmt(x0 + sign * r)},${fmt(busY)}`,
    `L${fmt(x1 - sign * r)},${fmt(busY)}`,
    `Q${fmt(x1)},${fmt(busY)} ${fmt(x1)},${fmt(busY + r)}`,
    `L${fmt(x1)},${fmt(y1)}`,
  ].join(' ')
}

function measureOrgWidths(node) {
  for (const c of node.children) measureOrgWidths(c)
  node.childrenW =
    node.children.length === 0
      ? 0
      : node.children.reduce((s, c) => s + c.subtreeW, 0) +
        LAYOUT.ORG_GAP_X * (node.children.length - 1)
  node.subtreeW = Math.max(node.rectW, node.childrenW)
}

// 父節點對齊在第一個與最後一個子節點中間，但不超出自己子樹的寬度，免得撞到旁邊的子樹
function placeOrgX(node, left) {
  let cursor = left + (node.subtreeW - node.childrenW) / 2
  for (const c of node.children) {
    placeOrgX(c, cursor)
    cursor += c.subtreeW + LAYOUT.ORG_GAP_X
  }
  const kids = node.children
  const center =
    kids.length === 0 ? left + node.subtreeW / 2 : (kids[0].x + kids[kids.length - 1].x) / 2
  node.x = Math.min(
    Math.max(center, left + node.rectW / 2),
    left + node.subtreeW - node.rectW / 2,
  )
}

/**
 * Each subtree gets its own horizontal band (`subtreeW`), so sibling subtrees
 * never overlap; nodes of one depth share a row centered on the row's
 * tallest node.
 */
function layoutOrgChart(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  measureOrgWidths(root)
  placeOrgX(root, 0)

  const rowH = []
  for (const n of flat) rowH[n._depth] = Math.max(rowH[n._depth] || 0, n.rectH)
  const rowTop = [0]
  for (let d = 1; d < rowH.length; d++) rowTop[d] = rowTop[d - 1] + rowH[d - 1] + LAYOUT.ORG_RANK_GAP
  for (const n of flat) n.y = rowTop[n._depth] + rowH[n._depth] / 2

  return finishLayout(flat, (nodes, f) =>
    parentChildPairs(nodes, f).map(({ parent, child }) => ({
      id: `e${parent.id}-${child.id}`,
      fromId: parent.id,
      toId: child.id,
      d: buildVerticalEdge(
        parent.x,
        parent.y + parent.h / 2,
        child.x,
        child.y - child.h / 2,
        child.y - rowH[child.depth] / 2 - LAYOUT.ORG_RANK_GAP / 2,
        LAYOUT.CORNER_R,
      ),
    })),
  )
}

/**
 * A `{` opening rightward: ends at x `xEnd` on rows `y0` / `y1`, tip at
 * `(xEnd - BRACE_W, tipY)`, preceded by a leader from the parent's right edge
 * `(x0, tipY)` to the tip.
 */
export function buildBraceEdge(x0, tipY, xEnd, y0, y1) {
  const tipX = xEnd - LAYOUT.BRACE_W
  const spine = xEnd - LAYOUT.BRACE_W / 2
  const r = Math.max(0, Math.min(LAYOUT.BRACE_R, (tipY - y0) / 2, (y1 - tipY) / 2))
  return [
    `M${fmt(x0)},${fmt(tipY)} L${fmt(tipX)},${fmt(tipY)}`,
    `M${fmt(xEnd)},${fmt(y0)}`,
    `Q${fmt(spine)},${fmt(y0)} ${fmt(spine)},${fmt(y0 + r)}`,
    `L${fmt(spine)},${fmt(tipY - r)}`,
    `Q${fmt(spine)},${fmt(tipY)} ${fmt(tipX)},${fmt(tipY)}`,
    `Q${fmt(spine)},${fmt(tipY)} ${fmt(spine)},${fmt(tipY + r)}`,
    `L${fmt(spine)},${fmt(y1 - r)}`,
    `Q${fmt(spine)},${fmt(y1)} ${fmt(xEnd)},${fmt(y1)}`,
  ].join(' ')
}

function braceEdges(nodes, flat) {
  return flat
    .filter((n) => n.children.length > 0)
    .map((n) => {
      const parent = nodes[n._id]
      const kids = n.children.map((c) => nodes[c._id])
      const first = kids[0]
      const last = kids[kids.length - 1]
      const parentRight = parent.x + parent.w / 2
      const childLeft = first.x - first.w / 2
      const d =
        kids.length === 1
          ? `M${fmt(parentRight)},${fmt(parent.y)} L${fmt(childLeft)},${fmt(first.y)}`
          : buildBraceEdge(
              parentRight,
              parent.y,
              childLeft - LAYOUT.BRACE_GAP,
              first.y - first.h / 2,
              last.y + last.h / 2,
            )
      return { id: `b${parent.id}`, fromId: parent.id, toId: null, d }
    })
}

function layoutBraceMap(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  placeRightward(root, root.children)
  return finishLayout(flat, braceEdges)
}

const timelineStemX = (event) => event.x - event.w / 2 + LAYOUT.TREE_INDENT / 2

/**
 * Horizontal trunk from `x0` to `tip` on row `y`, ending in an open
 * arrowhead at `tip` that points right.
 */
export function buildArrowLine(x0, tip, y) {
  const back = tip - LAYOUT.ARROW_L
  return [
    `M${fmt(x0)},${fmt(y)} L${fmt(tip)},${fmt(y)}`,
    `M${fmt(back)},${fmt(y - LAYOUT.ARROW_W)} L${fmt(tip)},${fmt(y)} L${fmt(back)},${fmt(y + LAYOUT.ARROW_W)}`,
  ].join(' ')
}

function timelineEdges(nodes, flat) {
  const root = nodes[0]
  const edges = []
  if (root && flat[0].children.length > 0) {
    const end = Math.max(...nodes.map((n) => n.x + n.w / 2)) + LAYOUT.AXIS_TAIL
    edges.push({
      id: 'axis',
      fromId: root.id,
      toId: null,
      trunk: true,
      d: buildArrowLine(root.x + root.w / 2, end, root.y),
    })
  }
  for (const { parent, child } of parentChildPairs(nodes, flat)) {
    if (parent !== root) {
      edges.push(treeEdge(parent, child))
      continue
    }
    const x = timelineStemX(child)
    const nearEdge = child.y + ((child.y < root.y ? 1 : -1) * child.h) / 2
    edges.push({
      id: `e${root.id}-${child.id}`,
      fromId: root.id,
      toId: child.id,
      d: `M${fmt(x)},${fmt(root.y)} L${fmt(x)},${fmt(nearEdge)}`,
    })
  }
  return edges
}

function timelineMarkers(nodes, flat) {
  const root = nodes[0]
  return flat[0].children.map((c) => {
    const event = nodes[c._id]
    return { id: `m${event.id}`, x: timelineStemX(event), y: root.y }
  })
}

/**
 * Events alternate above / below the axis (y = 0). Each event's outline is a
 * tree-chart block, mirrored vertically above the axis so it grows away from
 * it. An event starts at least TIMELINE_STEP after the previous one and clear
 * of the last block on its own side; opposite sides never collide.
 */
function layoutTimeline(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  root.x = root.rectW / 2
  root.y = 0
  let prevLeft = -Infinity
  const sideRight = { [-1]: -Infinity, [1]: -Infinity }
  root.children.forEach((event, i) => {
    const side = i % 2 === 0 ? -1 : 1
    const block = placeTreeBlock(event)
    const left = Math.max(
      root.rectW + LAYOUT.TIMELINE_GAP,
      prevLeft + LAYOUT.TIMELINE_STEP,
      sideRight[side] + LAYOUT.TIMELINE_GAP,
    )
    for (const n of block.members) {
      n.x += left
      n.y = side * (LAYOUT.TIMELINE_STEM + n.y)
    }
    prevLeft = left
    sideRight[side] = left + block.width
  })
  return finishLayout(flat, timelineEdges, timelineMarkers)
}

const nearEdgeY = (n, axisY) => n.y + ((n.y < axisY ? 1 : -1) * n.h) / 2

// 大骨與主骨交會的 x：大骨節點放在斜線末端，往回推 reach × FISH_RUN 就是交會點
function fishJunctionX(bone, axisY) {
  return bone.x + Math.abs(nearEdgeY(bone, axisY) - axisY) * LAYOUT.FISH_RUN
}

function fishboneEdges(nodes, flat) {
  const root = nodes[0]
  const edges = []
  if (flat[0].children.length > 0) {
    // 箭頭尖端停在魚頭左緣前一點，不要戳進框裡
    edges.push({
      id: 'spine',
      fromId: root.id,
      toId: null,
      trunk: true,
      d: buildArrowLine(
        Math.min(...nodes.map((n) => n.x - n.w / 2)),
        root.x - root.w / 2 - LAYOUT.ARROW_W / 2,
        root.y,
      ),
    })
  }
  for (const n of flat) {
    if (n._parentId === null) continue
    const parent = nodes[n._parentId]
    const child = nodes[n._id]
    const id = `e${parent.id}-${child.id}`
    if (n._depth === 1) {
      const jx = fishJunctionX(child, root.y)
      edges.push({
        id,
        fromId: parent.id,
        toId: child.id,
        d: `M${fmt(jx)},${fmt(root.y)} L${fmt(child.x)},${fmt(nearEdgeY(child, root.y))}`,
      })
    } else if (n._depth === 2) {
      const attachX = fishJunctionX(parent, root.y) - Math.abs(child.y - root.y) * LAYOUT.FISH_RUN
      edges.push({
        id,
        fromId: parent.id,
        toId: child.id,
        d: `M${fmt(attachX)},${fmt(child.y)} L${fmt(child.x + child.w / 2)},${fmt(child.y)}`,
      })
    } else {
      edges.push(treeEdge(parent, child))
    }
  }
  return edges
}

/**
 * Place one big bone with its junction on the spine at (0, 0) and `side` -1
 * (above) or 1 (below). Each small bone and its descendants form a tree-chart
 * block, stacked outward from the spine in outline order. A block sits
 * entirely left of the bone line at the block's farthest reach, so the
 * slanted line never runs through it; its small-bone line runs from the
 * bone to the block's first row. Returns the placed nodes.
 */
function placeFishBone(bone, side) {
  const placed = [bone]
  let u = LAYOUT.FISH_ROW_START
  for (const row of bone.children) {
    const block = placeTreeBlock(row)
    const far = u + block.height
    const blockLeft = -far * LAYOUT.FISH_RUN - LAYOUT.FISH_LEN - block.width
    // 區塊裡第一列是小骨節點本身：上方的大骨往上長，小骨節點在區塊離主骨最遠的那一側
    const blockTop = side < 0 ? -far : u
    for (const n of block.members) {
      n.x += blockLeft
      n.y += blockTop
      placed.push(n)
    }
    u = far + LAYOUT.GAP_Y
  }
  const reach = bone.children.length === 0 ? LAYOUT.FISH_BONE_MIN : u - LAYOUT.GAP_Y + LAYOUT.FISH_ROW_START
  bone.x = -reach * LAYOUT.FISH_RUN
  bone.y = side * (reach + bone.rectH / 2)
  return placed
}

function layoutFishbone(tree, font) {
  const { root, flat } = prepareTree(tree, font)
  root.x = 0
  root.y = 0
  let prevJunction = Infinity
  const sideLeft = { [-1]: Infinity, [1]: Infinity }
  root.children.forEach((bone, i) => {
    const side = i % 2 === 0 ? -1 : 1
    const placed = placeFishBone(bone, side)
    const minX = Math.min(...placed.map((n) => n.x - n.rectW / 2))
    const maxX = Math.max(0, ...placed.map((n) => n.x + n.rectW / 2))
    const junction = Math.min(
      -root.rectW / 2 - LAYOUT.FISH_GAP - maxX,
      prevJunction - LAYOUT.FISH_STEP,
      sideLeft[side] - LAYOUT.FISH_GAP - maxX,
    )
    for (const n of placed) n.x += junction
    prevJunction = junction
    sideLeft[side] = junction + minX
  })
  return finishLayout(flat, fishboneEdges)
}

// -----------------------------------------------------------------------------
// Radial layout (subtree-local / "Gource-style")
// -----------------------------------------------------------------------------

function measureRadial(node, font) {
  const dims = naturalContentDims(node, font)
  node.lines = dims.lines
  node.textW = dims.textW
  node.rectW = dims.rectW
  node.rectH = dims.rectH
  for (const c of node.children) measureRadial(c, font)
  // Equalize child heights per parent for visual flush, same rule as LR/RL.
  equalizeChildHeights(node.children)
  const isLeaf = node.children.length === 0
  node._leaves = isLeaf ? 1 : node.children.reduce((s, c) => s + c._leaves, 0)
  node._leafW = isLeaf ? node.rectW : node.children.reduce((s, c) => s + c._leafW, 0)
  node._leafH = isLeaf ? node.rectH : node.children.reduce((s, c) => s + c._leafH, 0)
}

// 子樹的葉節點沿切線方向排開時需要的總長度：朝左右展開時葉節點上下疊，佔的是高度；
// 朝上下展開時葉節點左右排，佔的是寬度
function tangentialDemand(node, angle) {
  return (
    node._leafW * Math.abs(Math.sin(angle)) +
    node._leafH * Math.abs(Math.cos(angle)) +
    node._leaves * LAYOUT.GAP_Y
  )
}

/**
 * Allocate `totalSlice` radians among `children` in proportion to `weights`
 * with a MIN_ANGLE floor per child. If MIN_ANGLE × children overflows the
 * parent's slice we proportionally scale back rather than letting subtrees
 * walk across the whole ring — readability suffers below the floor, but
 * silent overlap with neighboring subtrees is the worse outcome.
 */
function allocateAngleSlices(children, totalSlice, weights) {
  const totalWeight = weights.reduce((s, w) => s + w, 0)
  const minAngle = LAYOUT.MIN_ANGLE
  const natural = weights.map((w) =>
    totalWeight > 0 ? (w / totalWeight) * totalSlice : totalSlice / children.length,
  )

  let usedByClamped = 0
  let unclampedWeight = 0
  const final = natural.map((q, i) => {
    if (q < minAngle) {
      usedByClamped += minAngle
      return minAngle
    }
    unclampedWeight += weights[i]
    return null
  })
  const remaining = Math.max(0, totalSlice - usedByClamped)
  for (let i = 0; i < final.length; i++) {
    if (final[i] !== null) continue
    final[i] =
      unclampedWeight > 0
        ? (weights[i] / unclampedWeight) * remaining
        : remaining / children.length
  }

  const totalAllocated = final.reduce((s, q) => s + q, 0)
  if (totalAllocated > totalSlice) {
    const scale = totalSlice / totalAllocated
    for (let i = 0; i < final.length; i++) final[i] *= scale
  }
  return final
}

function sliceCenters(outwardAngle, sectorWidth, slices) {
  let cursor = outwardAngle - sectorWidth / 2
  return slices.map((slice) => {
    const center = cursor + slice / 2
    cursor += slice
    return center
  })
}

// 子樹需要的切線長度取決於它落在哪個方向，方向又取決於分配到的角度，
// 所以從葉節點數的分配開始，用需求重新分配幾輪讓兩者收斂
const DEMAND_PASSES = 4

function allocateSlicesByDemand(children, outwardAngle, sectorWidth) {
  let slices = allocateAngleSlices(children, sectorWidth, children.map((c) => c._leaves))
  for (let pass = 0; pass < DEMAND_PASSES; pass++) {
    const angles = sliceCenters(outwardAngle, sectorWidth, slices)
    const demands = children.map((c, i) => tangentialDemand(c, angles[i]))
    slices = allocateAngleSlices(children, sectorWidth, demands)
  }
  return slices
}

/**
 * Distance from a parent's center to a child's center along the radial
 * direction `angle`.
 *
 * Two constraints, take the larger:
 *
 *   - Radial clearance: the parent's and the child's half-extent along
 *     `angle` plus RING_GAP, so the child never clips the parent. A box's
 *     extent along a direction is `w·|cos| + h·|sin|`: labels are much
 *     wider than tall, so a child above its parent sits far closer than
 *     one beside it.
 *   - Chord clearance: when the child has many siblings packed into a
 *     narrow wedge, an angularly-adjacent sibling sits at angular distance
 *     ≈ `sliceAngle` from this child. The chord between two centers at
 *     radius `d`, separated by angle `s`, is `2·d·sin(s/2)`. That chord runs
 *     tangentially, so it must span the child's extent across `angle`
 *     (`w·|sin| + h·|cos|`) plus a gap, otherwise siblings collide.
 *     Solving for `d` gives the formula below — narrow slices push the
 *     whole sibling fan outward.
 *
 * The chord branch is skipped for `sliceAngle ≥ π` (the parent has only
 * one child and gets the full hemisphere — there is no neighboring sibling
 * to collide with) to avoid a divide-by-zero at `sin(π/2) = 1`/`sin(π)=0`
 * and because the radial constraint already dominates in that case.
 */
function radialChildDistance(parent, child, angle, sliceAngle) {
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  const parentR = (parent.rectW * cos + parent.rectH * sin) / 2
  const childR = (child.rectW * cos + child.rectH * sin) / 2
  const baseDist = parentR + LAYOUT.RING_GAP + childR
  const half = sliceAngle / 2
  if (half <= 0 || half >= Math.PI / 2) return baseDist
  const minChord = child.rectW * sin + child.rectH * cos + LAYOUT.GAP_Y
  const chordDist = minChord / 2 / Math.sin(half)
  return Math.max(baseDist, chordDist)
}

/**
 * Recursively place `node`'s children. The children fan out in an angular
 * `sectorWidth` window centered on `outwardAngle` (the direction this
 * node was reached from its parent — for the root, the full 2π so the
 * first ring spreads all the way around).
 *
 * Each child inherits its allocated slice as its own sector, which keeps
 * the subtree's descendants confined to that wedge — siblings of different
 * subtrees can't overlap angularly, which is the property that prevents
 * deep branches from crashing into each other.
 */
function placeRadialSubtree(node, outwardAngle, sectorWidth) {
  if (node.children.length === 0) return

  const slices = allocateSlicesByDemand(node.children, outwardAngle, sectorWidth)
  const angles = sliceCenters(outwardAngle, sectorWidth, slices)
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i]
    const slice = slices[i]
    const angle = angles[i]
    const dist = radialChildDistance(node, child, angle, slice)
    child.x = node.x + dist * Math.cos(angle)
    child.y = node.y + dist * Math.sin(angle)
    child.angle = angle
    child.r = dist
    placeRadialSubtree(child, angle, slice)
  }
}

function layoutRadial(tree, font) {
  const root = cloneTree(tree)
  const flat = []
  annotate(root, 0, null, flat, { n: 0 })
  measureRadial(root, font)

  // Root anchors the world origin; its `angle`/`r` carry no geometric
  // meaning, but the renderer expects the fields to exist on every node.
  root.x = 0
  root.y = 0
  root.angle = 0
  root.r = 0
  placeRadialSubtree(root, 0, Math.PI * 2)

  const nodes = flat.map((n) => ({
    id: n._id,
    depth: n._depth,
    text: n.text,
    lines: n.lines,
    image: n.image || null,
    textW: n.textW,
    x: n.x,
    y: n.y,
    w: n.rectW,
    h: n.rectH,
    // `angle` is the direction from this node's PARENT (not the root) at
    // which it was placed; `r` is the distance from its parent. Both are
    // exposed for downstream code that wants to draw radial-aware
    // decorations, but the layout itself no longer assumes a shared origin.
    angle: n.angle,
    r: n.r,
  }))
  const byId = new Map(nodes.map((n) => [n.id, n]))

  const bbox = unionBboxOfNodes(nodes)
  const dx = LAYOUT.RADIAL_PAD - bbox.minX
  const dy = LAYOUT.RADIAL_PAD - bbox.minY
  translateNodes(nodes, dx, dy)

  // Straight parent → child segments. The previous concentric-ring radial
  // used a quadratic bezier whose control point sat on the radial line
  // through the global origin; that geometry no longer applies because
  // children are now positioned relative to their parent rather than the
  // root, and a curve toward the global center would bow against the
  // visual tree direction.
  const edges = []
  for (const n of flat) {
    if (n._parentId === null) continue
    const parent = byId.get(n._parentId)
    const child = byId.get(n._id)
    edges.push({
      id: `e${parent.id}-${child.id}`,
      fromId: parent.id,
      toId: child.id,
      d: `M${fmt(parent.x)},${fmt(parent.y)} L${fmt(child.x)},${fmt(child.y)}`,
    })
  }

  const finalBbox = unionBboxOfNodes(nodes)
  const width = finalBbox.maxX + LAYOUT.RADIAL_PAD
  const height = finalBbox.maxY + LAYOUT.RADIAL_PAD
  return { nodes, edges, markers: [], viewBox: [0, 0, width, height] }
}

// -----------------------------------------------------------------------------
// Public entry point
// -----------------------------------------------------------------------------

const KNOWN_LAYOUTS = new Set(MINDMAP_LAYOUTS)

const LAYOUT_BUILDERS = {
  lr: (tree, font) => layoutLogic(tree, font, 'lr'),
  rl: (tree, font) => layoutLogic(tree, font, 'rl'),
  both: layoutBothSides,
  tree: layoutTreeChart,
  org: layoutOrgChart,
  brace: layoutBraceMap,
  timeline: layoutTimeline,
  fishbone: layoutFishbone,
  radial: layoutRadial,
}

/**
 * Compute layout for a mindmap tree. `options.layout` picks the structure
 * (see `MINDMAP_LAYOUTS`). Unknown / missing values fall back to `'lr'` so a
 * stale frontend never explodes on a value introduced later.
 */
export function layoutMindmap(tree, options = {}) {
  const layout = KNOWN_LAYOUTS.has(options.layout) ? options.layout : 'lr'
  // 節點寬度要用實際繪製的字型量，否則換成手寫字型後文字會超出框
  const font = `${FONT_SIZE}px ${options.fontFamily || FONT_FAMILY}`
  return LAYOUT_BUILDERS[layout](tree, font)
}
