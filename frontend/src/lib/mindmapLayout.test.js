import { describe, it, expect, beforeEach } from 'vitest'
import {
  LAYOUT,
  buildEdgePath,
  buildOrthogonalEdge,
  buildRadialEdge,
  layoutMindmap,
  measureText,
  wrapText,
  _resetMeasureCacheForTests,
} from './mindmapLayout'

const leaf = (text) => ({ text, children: [] })
const node = (text, children) => ({ text, children })

beforeEach(() => {
  _resetMeasureCacheForTests()
})

describe('measureText (jsdom fallback)', () => {
  it('returns 0 for empty input', () => {
    expect(measureText('')).toBe(0)
  })

  it('gives CJK strings roughly 2× the width of ASCII of the same length', () => {
    const ascii = measureText('abc')
    const cjk = measureText('日本行')
    expect(cjk).toBeGreaterThan(ascii)
  })

  it('caches repeated measurements', () => {
    const first = measureText('cache-me')
    const second = measureText('cache-me')
    expect(first).toBe(second)
  })
})

describe('layoutMindmap font', () => {
  it('sizes nodes with the font they will be drawn in', () => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = () => ({
      font: '',
      measureText(text) {
        return { width: text.length * (this.font.includes('Wide Hand') ? 20 : 8) }
      },
    })
    try {
      const tree = leaf('Root')
      const narrow = layoutMindmap(tree, { fontFamily: 'Narrow Sans' }).nodes[0]
      const wide = layoutMindmap(tree, { fontFamily: 'Wide Hand' }).nodes[0]
      expect(wide.w - narrow.w).toBe(4 * (20 - 8))
    } finally {
      HTMLCanvasElement.prototype.getContext = original
    }
  })
})

describe('buildEdgePath', () => {
  it('degenerates to a straight line when y matches', () => {
    expect(buildEdgePath(0, 10, 50, 10, 6)).toBe('M0,10 L50,10')
  })

  it('emits a rounded elbow with clamped radius', () => {
    const d = buildEdgePath(0, 0, 100, 80, 6)
    // Segments present, mid-x at 50, radius 6.
    expect(d).toContain('M0,0')
    expect(d).toContain('L44,0') // mx - r = 50 - 6
    expect(d).toContain('Q50,0 50,6') // first arc at parent y
    expect(d).toContain('Q50,80 56,80') // second arc at child y
    expect(d).toContain('L100,80')
  })

  it('handles downward → upward direction symmetrically', () => {
    const up = buildEdgePath(0, 80, 100, 0, 6)
    expect(up).toContain('Q50,80 50,74') // moving up → sign = -1
    expect(up).toContain('Q50,0 56,0')
  })

  it('bends toward the child when the edge runs right to left', () => {
    const d = buildEdgePath(100, 0, 0, 80, 6)
    expect(d).toContain('L56,0') // mx + r：從右邊進入轉角
    expect(d).toContain('Q50,80 44,80') // 轉角後繼續往左
    expect(d).toContain('L0,80')
  })

  it('clamps radius so it never exceeds half the vertical drop', () => {
    // |y1 - y0|/2 = 1, radius 6 → clamped to 1.
    const d = buildEdgePath(0, 0, 100, 2, 6)
    expect(d).toContain('Q50,0 50,1')
    expect(d).toContain('Q50,2 51,2')
  })

  it('clamps radius to the horizontal segment length', () => {
    // |mx - x0| = 5 with x0=0, x1=10 → radius capped at 5.
    const d = buildEdgePath(0, 0, 10, 40, 6)
    expect(d).toContain('Q5,0 5,5')
    expect(d).toContain('Q5,40 10,40')
  })
})

describe('layoutMindmap — single node', () => {
  it('places the root inside the top-left padding', () => {
    const { nodes, edges, viewBox } = layoutMindmap(leaf('Solo'))
    expect(nodes).toHaveLength(1)
    expect(edges).toHaveLength(0)
    const n = nodes[0]
    expect(n.x).toBeCloseTo(LAYOUT.PAD_L + n.w / 2, 5)
    expect(n.y).toBeCloseTo(LAYOUT.PAD_T + n.h / 2, 5)
    expect(viewBox[0]).toBe(0)
    expect(viewBox[1]).toBe(0)
    expect(viewBox[2]).toBeGreaterThan(n.x + n.w / 2)
    expect(viewBox[3]).toBeGreaterThan(n.y + n.h / 2)
  })
})

describe('layoutMindmap — linear chain', () => {
  it('puts three depths into three columns with increasing x', () => {
    const tree = node('A', [node('B', [leaf('C')])])
    const { nodes, edges } = layoutMindmap(tree)
    expect(nodes).toHaveLength(3)
    expect(edges).toHaveLength(2)
    const [a, b, c] = nodes
    expect(a.depth).toBe(0)
    expect(b.depth).toBe(1)
    expect(c.depth).toBe(2)
    expect(a.x).toBeLessThan(b.x)
    expect(b.x).toBeLessThan(c.x)
    // Linear chain → all three share the same y (each has one child centered on self).
    expect(a.y).toBeCloseTo(b.y, 5)
    expect(b.y).toBeCloseTo(c.y, 5)
  })
})

describe('layoutMindmap — per-depth width alignment', () => {
  it('widens narrower siblings to the widest in the group', () => {
    const tree = node('R', [leaf('short'), leaf('a much longer label')])
    const { nodes } = layoutMindmap(tree)
    const [, left, right] = nodes
    expect(left.w).toBe(right.w)
    expect(left.w).toBeGreaterThan(0)
  })

  it('gives every node at the same depth the same width, even across parents', () => {
    // parent A has long children, parent B has short ones — both at depth 2.
    const tree = node('R', [
      node('A', [leaf('verrrrry long label one'), leaf('verrrrry long label two')]),
      node('B', [leaf('x'), leaf('y')]),
    ])
    const { nodes } = layoutMindmap(tree)
    const byText = new Map(nodes.map((n) => [n.text, n]))
    const aKids = [byText.get('verrrrry long label one'), byText.get('verrrrry long label two')]
    const bKids = [byText.get('x'), byText.get('y')]
    // All depth-2 nodes share the same width — driven by the widest one.
    expect(aKids[0].w).toBe(aKids[1].w)
    expect(bKids[0].w).toBe(bKids[1].w)
    expect(aKids[0].w).toBe(bKids[0].w)
    // Per-depth column alignment is preserved — same x center at depth 2.
    expect(aKids[0].x).toBeCloseTo(bKids[0].x, 5)
    expect(aKids[1].x).toBeCloseTo(bKids[1].x, 5)
  })
})

describe('layoutMindmap — sibling stacking', () => {
  it('stacks siblings vertically with GAP_Y between them', () => {
    const tree = node('R', [leaf('A'), leaf('B')])
    const { nodes } = layoutMindmap(tree)
    const [, a, b] = nodes
    const gap = b.y - b.h / 2 - (a.y + a.h / 2)
    expect(gap).toBeCloseTo(LAYOUT.GAP_Y, 5)
  })

  it('centers parent y on the midpoint of its subtree extent', () => {
    const tree = node('R', [leaf('A'), leaf('B'), leaf('C')])
    const { nodes } = layoutMindmap(tree)
    const [r, a, , c] = nodes
    const expectedY = (a.y - a.h / 2 + (c.y + c.h / 2)) / 2
    expect(r.y).toBeCloseTo(expectedY, 5)
  })
})

describe('layoutMindmap — edges anchor to node edges', () => {
  it('edge path starts at parent right-edge midpoint and ends at child left-edge midpoint', () => {
    const tree = node('R', [leaf('child')])
    const { nodes, edges } = layoutMindmap(tree)
    const [parent, child] = nodes
    const d = edges[0].d
    const startX = parent.x + parent.w / 2
    const endX = child.x - child.w / 2
    expect(d.startsWith(`M${startX},`)).toBe(true)
    expect(d.endsWith(`L${endX},${child.y}`)).toBe(true)
  })
})

describe('layoutMindmap — does not mutate input', () => {
  it('does not attach layout scribble fields (_id, rectW, subtreeH) to caller tree', () => {
    const tree = node('R', [leaf('A'), leaf('B')])
    layoutMindmap(tree)
    expect(tree._id).toBeUndefined()
    expect(tree.rectW).toBeUndefined()
    expect(tree.subtreeH).toBeUndefined()
    for (const c of tree.children) {
      expect(c._id).toBeUndefined()
      expect(c.rectW).toBeUndefined()
    }
  })
})

describe('layoutMindmap — image support', () => {
  const imgLeaf = (text, src = '/api/media/x.png', alt = '') => ({
    text,
    image: { src, alt },
    children: [],
  })

  it('widens rectW to fit image + gap + text and lifts rectH to image height', () => {
    const tree = node('R', [imgLeaf('hello')])
    const { nodes } = layoutMindmap(tree)
    const child = nodes[1]
    // rectH must accommodate the IMG_SIZE thumbnail with PAD_Y on each side.
    expect(child.h).toBe(LAYOUT.IMG_SIZE + LAYOUT.PAD_Y * 2)
    // rectW must include image + IMG_GAP + text width + 2·PAD_X (>= a comparable text-only rect).
    expect(child.w).toBeGreaterThan(LAYOUT.IMG_SIZE + LAYOUT.IMG_GAP + LAYOUT.PAD_X * 2)
    // textW is exposed for the renderer to position the label.
    expect(child.textW).toBeGreaterThan(0)
  })

  it('handles image-only nodes (empty text)', () => {
    const tree = node('R', [imgLeaf('')])
    const { nodes } = layoutMindmap(tree)
    const child = nodes[1]
    expect(child.text).toBe('')
    expect(child.image).not.toBeNull()
    // No text → rectW = IMG_SIZE + 2·PAD_X (no IMG_GAP).
    expect(child.w).toBe(LAYOUT.IMG_SIZE + LAYOUT.PAD_X * 2)
    expect(child.textW).toBe(0)
  })

  it('equalizes rectH per-parent so a sibling without image is heightened', () => {
    const tree = node('R', [imgLeaf('with-image'), leaf('no-image')])
    const { nodes } = layoutMindmap(tree)
    const [, withImg, plain] = nodes
    expect(withImg.h).toBe(plain.h)
    expect(plain.h).toBeGreaterThanOrEqual(LAYOUT.IMG_SIZE + LAYOUT.PAD_Y * 2)
  })

  it('keeps the image reference on the layout node', () => {
    const tree = node('R', [imgLeaf('x', '/api/media/foo.png', 'foo')])
    const { nodes } = layoutMindmap(tree)
    expect(nodes[1].image).toEqual({ src: '/api/media/foo.png', alt: 'foo' })
  })
})

describe('layoutMindmap — viewBox covers everything', () => {
  it('viewBox right edge is at least the rightmost node right + right padding', () => {
    const tree = node('Root', [
      node('Branch', [leaf('Leaf A'), leaf('Leaf B')]),
    ])
    const { nodes, viewBox } = layoutMindmap(tree)
    const maxRight = Math.max(...nodes.map((n) => n.x + n.w / 2))
    expect(viewBox[2]).toBeGreaterThanOrEqual(maxRight + LAYOUT.PAD_R - 0.01)
  })
})

describe('buildOrthogonalEdge alias', () => {
  it('buildEdgePath is the same function as buildOrthogonalEdge', () => {
    expect(buildEdgePath).toBe(buildOrthogonalEdge)
  })
})

describe('layoutMindmap — RL layout', () => {
  it('mirrors x of every node around the viewBox horizontal center', () => {
    const tree = node('Root', [
      node('Branch', [leaf('A'), leaf('B')]),
      leaf('Solo'),
    ])
    const lr = layoutMindmap(tree, { layout: 'lr' })
    const rl = layoutMindmap(tree, { layout: 'rl' })
    expect(lr.nodes.length).toBe(rl.nodes.length)
    // viewBox width is identical (same content, same padding rules).
    expect(rl.viewBox[2]).toBeCloseTo(lr.viewBox[2], 5)
    // y is unchanged; x is mirrored around viewBox.w / 2.
    const center = lr.viewBox[2] / 2
    for (let i = 0; i < lr.nodes.length; i++) {
      const a = lr.nodes[i]
      const b = rl.nodes[i]
      expect(b.y).toBeCloseTo(a.y, 5)
      expect(b.x).toBeCloseTo(2 * center - a.x, 5)
    }
  })

  it('places the root on the right side', () => {
    const tree = node('R', [leaf('A'), leaf('B')])
    const { nodes, viewBox } = layoutMindmap(tree, { layout: 'rl' })
    const root = nodes[0]
    expect(root.x).toBeGreaterThan(viewBox[2] / 2)
  })

  it('edge path starts at parent left-edge midpoint and ends at child right-edge midpoint', () => {
    const tree = node('R', [leaf('child')])
    const { nodes, edges } = layoutMindmap(tree, { layout: 'rl' })
    const [parent, child] = nodes
    const d = edges[0].d
    const startX = parent.x - parent.w / 2
    const endX = child.x + child.w / 2
    expect(d.startsWith(`M${startX},`)).toBe(true)
    expect(d.endsWith(`L${endX},${child.y}`)).toBe(true)
  })
})

describe('layoutMindmap — radial layout', () => {
  it('places the lone root inside positive viewBox space', () => {
    const { nodes, edges, viewBox } = layoutMindmap(leaf('Solo'), { layout: 'radial' })
    expect(nodes).toHaveLength(1)
    expect(edges).toHaveLength(0)
    const r = nodes[0]
    expect(r.x).toBeGreaterThan(0)
    expect(r.y).toBeGreaterThan(0)
    expect(viewBox[0]).toBe(0)
    expect(viewBox[1]).toBe(0)
    expect(viewBox[2]).toBeGreaterThan(r.x + r.w / 2)
    expect(viewBox[3]).toBeGreaterThan(r.y + r.h / 2)
  })

  it('places four equal-depth leaves equally spaced on a single ring', () => {
    const tree = node('R', [leaf('A'), leaf('B'), leaf('C'), leaf('D')])
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    const root = nodes[0]
    const leaves = nodes.slice(1)
    // All leaves share a radius (same depth → same ring).
    const radii = leaves.map((n) =>
      Math.hypot(n.x - root.x, n.y - root.y),
    )
    for (let i = 1; i < radii.length; i++) {
      expect(radii[i]).toBeCloseTo(radii[0], 1)
    }
    // Adjacent angular spacing is uniform (≈ 90° around the root).
    const angles = leaves
      .map((n) => Math.atan2(n.y - root.y, n.x - root.x))
      .sort((a, b) => a - b)
    const gaps = []
    for (let i = 1; i < angles.length; i++) gaps.push(angles[i] - angles[i - 1])
    gaps.push(2 * Math.PI - (angles[angles.length - 1] - angles[0]))
    const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length
    for (const g of gaps) expect(g).toBeCloseTo(avg, 1)
  })

  it('allocates angular budget by leaf count, not subtree depth', () => {
    // Branch B has 5 leaves; branch A has 1 leaf. B should take ~5× the
    // angular slice that A does.
    const tree = node('R', [
      node('A', [leaf('a1')]),
      node('B', [leaf('b1'), leaf('b2'), leaf('b3'), leaf('b4'), leaf('b5')]),
    ])
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    const root = nodes[0]
    const aBranch = nodes.find((n) => n.text === 'A')
    const bBranch = nodes.find((n) => n.text === 'B')
    const aLeaves = nodes.filter((n) => /^a\d$/.test(n.text || ''))
    const bLeaves = nodes.filter((n) => /^b\d$/.test(n.text || ''))

    const angOf = (n) => Math.atan2(n.y - root.y, n.x - root.x)
    const minMax = (xs) => [Math.min(...xs), Math.max(...xs)]
    // Including the branch root in each side's angular extent so the
    // single-leaf branch isn't measured as a 0-width slice.
    const [aMin, aMax] = minMax([angOf(aBranch), ...aLeaves.map(angOf)])
    const [bMin, bMax] = minMax([angOf(bBranch), ...bLeaves.map(angOf)])
    const aSpan = aMax - aMin
    const bSpan = bMax - bMin
    // Allow generous tolerance: MIN_ANGLE clamping and bbox translation make
    // the ratio approximate, but B's slice should clearly dwarf A's.
    expect(bSpan).toBeGreaterThan(aSpan * 2)
  })

  it('respects MIN_ANGLE so very wide trees do not collapse to zero arc', () => {
    const children = []
    for (let i = 0; i < 40; i++) children.push(leaf(`leaf-${i}`))
    const tree = node('R', children)
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    const root = nodes[0]
    const angles = nodes
      .slice(1)
      .map((n) => Math.atan2(n.y - root.y, n.x - root.x))
      .sort((a, b) => a - b)
    // All adjacent leaves should sit at least MIN_ANGLE apart (allowing for
    // the wraparound being skipped — we only check forward gaps here).
    for (let i = 1; i < angles.length; i++) {
      const gap = angles[i] - angles[i - 1]
      expect(gap + 1e-6).toBeGreaterThanOrEqual(LAYOUT.MIN_ANGLE)
    }
  })

  it('places the root near the viewBox geometric center for a balanced star', () => {
    const tree = node('R', [leaf('A'), leaf('B'), leaf('C'), leaf('D')])
    const { nodes, viewBox } = layoutMindmap(tree, { layout: 'radial' })
    const root = nodes[0]
    // Tolerance covers the asymmetry between rectW and rectH (text labels
    // are wider than tall) — the root should still be ~centered.
    expect(root.x).toBeCloseTo(viewBox[2] / 2, -1)
    expect(root.y).toBeCloseTo(viewBox[3] / 2, -1)
  })

  it('falls back to LR for an unknown layout value', () => {
    const tree = node('R', [leaf('A')])
    const lr = layoutMindmap(tree, { layout: 'lr' })
    const fallback = layoutMindmap(tree, { layout: 'whatever' })
    expect(fallback.viewBox).toEqual(lr.viewBox)
    for (let i = 0; i < lr.nodes.length; i++) {
      expect(fallback.nodes[i].x).toBeCloseTo(lr.nodes[i].x, 5)
      expect(fallback.nodes[i].y).toBeCloseTo(lr.nodes[i].y, 5)
    }
  })
})

describe('buildRadialEdge', () => {
  it('emits a quadratic Bezier from parent to child anchored at the radial midpoint', () => {
    const parent = { x: 0, y: 0, r: 0, angle: 0 }
    const child = { x: 100, y: 0, r: 100, angle: 0 }
    const d = buildRadialEdge(parent, child)
    expect(d.startsWith('M0,0')).toBe(true)
    expect(d).toContain('Q')
    expect(d.endsWith('100,0')).toBe(true)
  })

  it('honors the origin offset so curves bow toward the translated radial center, not (0,0)', () => {
    // Parent at the center, child two units east. Without the origin offset,
    // the control point lands at (1, 0). With offset (10, 5), the radial
    // midpoint shifts to (10 + 1, 5 + 0) = (11, 5).
    const parent = { x: 10, y: 5, r: 0, angle: 0 }
    const child = { x: 12, y: 5, r: 2, angle: 0 }
    const d = buildRadialEdge(parent, child, { x: 10, y: 5 })
    // Q segment includes the translated control point.
    expect(d).toContain('Q11,5')
  })
})

describe('layoutMindmap — radial edge geometry', () => {
  // The subtree-local radial layout draws straight parent→child segments.
  // The pre-rewrite quadratic-bezier edge assumed every node sat on a ring
  // centered at the global origin, which is no longer true.
  it('emits a straight line from parent center to child center', () => {
    const tree = node('R', [leaf('A'), leaf('B'), leaf('C'), leaf('D')])
    const { nodes, edges } = layoutMindmap(tree, { layout: 'radial' })
    expect(edges.length).toBe(4)
    const byId = new Map(nodes.map((n) => [n.id, n]))
    for (const e of edges) {
      const parent = byId.get(e.fromId)
      const child = byId.get(e.toId)
      // Path is exactly "M{px},{py} L{cx},{cy}" — no Q segment.
      expect(e.d).not.toContain('Q')
      const m = /^M([-\d.]+),([-\d.]+) L([-\d.]+),([-\d.]+)$/.exec(e.d)
      expect(m).not.toBeNull()
      expect(parseFloat(m[1])).toBeCloseTo(parent.x, 1)
      expect(parseFloat(m[2])).toBeCloseTo(parent.y, 1)
      expect(parseFloat(m[3])).toBeCloseTo(child.x, 1)
      expect(parseFloat(m[4])).toBeCloseTo(child.y, 1)
    }
  })
})

describe('layoutMindmap — radial subtree-local placement', () => {
  // Regression for "everything sits on the same ring" — the pre-rewrite
  // concentric-ring radial put every depth-d node at the same distance
  // from the root regardless of its parent. The Gource-style rewrite makes
  // each parent the local center of its own children, so a grandchild's
  // distance from the root depends on where its parent landed.
  it('places a grandchild closer to its parent than to the root', () => {
    const tree = node('R', [node('A', [leaf('grandkid')])])
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    const r = nodes.find((n) => n.text === 'R')
    const a = nodes.find((n) => n.text === 'A')
    const gk = nodes.find((n) => n.text === 'grandkid')
    const distGkToR = Math.hypot(gk.x - r.x, gk.y - r.y)
    const distGkToA = Math.hypot(gk.x - a.x, gk.y - a.y)
    expect(distGkToA).toBeLessThan(distGkToR)
  })

  it('separates two depth-2 cousins by extending each from its own parent', () => {
    // Two single-leaf branches off the root. The leaves are depth-2 cousins.
    // In the old ring layout they'd share a radius; in the new layout each
    // leaf is one "step" out from its own parent — so the leaves' distance
    // from the root is approximately (root→parent) + (parent→leaf), not a
    // shared depth-2 ring.
    const tree = node('R', [node('A', [leaf('a1')]), node('B', [leaf('b1')])])
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    const r = nodes.find((n) => n.text === 'R')
    const a = nodes.find((n) => n.text === 'A')
    const a1 = nodes.find((n) => n.text === 'a1')
    const distRtoA = Math.hypot(a.x - r.x, a.y - r.y)
    const distAtoA1 = Math.hypot(a1.x - a.x, a1.y - a.y)
    const distRtoA1 = Math.hypot(a1.x - r.x, a1.y - r.y)
    // a1 reached via A: |R→a1| ≈ |R→A| + |A→a1| within rounding (a1 sits
    // along the outward direction from A).
    expect(distRtoA1).toBeCloseTo(distRtoA + distAtoA1, 0)
  })

  it('keeps a many-branch map within a few times the area of the LR layout', () => {
    const tree = node(
      'Product overview',
      Array.from({ length: 8 }, (_, i) =>
        node(`Area ${i}`, Array.from({ length: 4 }, (_, j) => leaf(`Feature item ${i}-${j}`))),
      ),
    )
    const area = ({ viewBox }) => viewBox[2] * viewBox[3]
    const radial = layoutMindmap(tree, { layout: 'radial' })
    const lr = layoutMindmap(tree, { layout: 'lr' })
    expect(area(radial)).toBeLessThan(area(lr) * 4)
  })

  it('does not overlap any two nodes in a many-branch map', () => {
    const tree = node(
      'Product overview',
      Array.from({ length: 8 }, (_, i) =>
        node(`Area ${i}`, Array.from({ length: i + 1 }, (_, j) => leaf(`Feature item ${i}-${j}`))),
      ),
    )
    const { nodes } = layoutMindmap(tree, { layout: 'radial' })
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const overlaps =
          Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2
        expect(overlaps, `${a.text} overlaps ${b.text}`).toBe(false)
      }
    }
  })
})

describe('wrapText', () => {
  it('keeps short text on one line', () => {
    expect(wrapText('hello')).toEqual(['hello'])
  })

  it('wraps long latin text at spaces', () => {
    const lines = wrapText('the quick brown fox jumps over the lazy dog again and again')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join(' ')).toBe('the quick brown fox jumps over the lazy dog again and again')
    expect(lines.every((l) => measureText(l) <= LAYOUT.MAX_TEXT_W)).toBe(true)
  })

  it('wraps CJK text that has no spaces', () => {
    const text = '這是一段很長的中文說明文字用來測試節點自動換行的行為'
    const lines = wrapText(text)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe(text)
  })

  it('grows the node box instead of clipping long text', () => {
    const long = '這是一段很長的中文說明文字用來測試節點自動換行的行為'
    const { nodes } = layoutMindmap({
      text: 'root',
      image: null,
      children: [{ text: long, image: null, children: [] }],
    })
    const child = nodes.find((n) => n.depth === 1)
    expect(child.lines.length).toBeGreaterThan(1)
    expect(child.h).toBeGreaterThan(LAYOUT.NODE_H)
  })

  it('does not inflate single-line siblings of a wrapped node', () => {
    const long = '這是一段很長的中文說明文字用來測試節點自動換行的行為'
    const { nodes } = layoutMindmap({
      text: 'root',
      image: null,
      children: [
        { text: long, image: null, children: [] },
        { text: '短', image: null, children: [] },
      ],
    })
    const short = nodes.find((n) => n.text === '短')
    expect(short.h).toBe(LAYOUT.NODE_H)
  })
})

function expectNoOverlap(nodes) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]
      const b = nodes[j]
      const overlaps =
        Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2
      expect(overlaps, `${a.text} overlaps ${b.text}`).toBe(false)
    }
  }
}

function expectViewBoxCovers({ nodes, viewBox }) {
  for (const n of nodes) {
    expect(n.x - n.w / 2).toBeGreaterThanOrEqual(0)
    expect(n.y - n.h / 2).toBeGreaterThanOrEqual(0)
    expect(n.x + n.w / 2).toBeLessThanOrEqual(viewBox[2])
    expect(n.y + n.h / 2).toBeLessThanOrEqual(viewBox[3])
  }
}

// 取出 path 的起點與終點座標
function pathEnds(d) {
  const nums = d.match(/-?\d+(\.\d+)?/g).map(Number)
  return { start: [nums[0], nums[1]], end: [nums.at(-2), nums.at(-1)] }
}

const byText = (nodes, text) => nodes.find((n) => n.text === text)

function pathPoints(d) {
  const nums = d.match(/-?\d+(\.\d+)?/g).map(Number)
  return nums.filter((_, i) => i % 2 === 0).map((x, i) => [x, nums[i * 2 + 1]])
}

// 箭頭尖端：path 裡最靠右的點
const arrowTip = (d) => pathPoints(d).reduce((a, p) => (p[0] > a[0] ? p : a))

// 尖端左側上下各有一條箭頭翼，dir = 1 表示箭頭朝右
function expectArrow(d, tip, dir) {
  const points = pathPoints(d)
  for (const sy of [-1, 1]) {
    const wing = [tip[0] - dir * LAYOUT.ARROW_L, tip[1] + sy * LAYOUT.ARROW_W]
    expect(points.some((p) => Math.abs(p[0] - wing[0]) < 0.01 && Math.abs(p[1] - wing[1]) < 0.01)).toBe(true)
  }
}

const manyBranches = node(
  'Product overview',
  Array.from({ length: 7 }, (_, i) =>
    node(`Area ${i}`, Array.from({ length: (i % 3) + 1 }, (_, j) => leaf(`Feature item ${i}-${j}`))),
  ),
)

describe('layoutMindmap — both sides', () => {
  it('puts the first branches on the right and the rest on the left, each side top to bottom', () => {
    const { nodes } = layoutMindmap(node('Root', ['a', 'b', 'c', 'd'].map(leaf)), { layout: 'both' })
    const [root, a, b, c, d] = ['Root', 'a', 'b', 'c', 'd'].map((t) => byText(nodes, t))
    expect(a.x).toBeGreaterThan(root.x)
    expect(b.x).toBeGreaterThan(root.x)
    expect(c.x).toBeLessThan(root.x)
    expect(d.x).toBeLessThan(root.x)
    expect(a.y).toBeLessThan(b.y)
    expect(c.y).toBeLessThan(d.y)
  })

  it('splits where the two sides come closest in height', () => {
    const big = node('big', ['b1', 'b2', 'b3', 'b4', 'b5'].map(leaf))
    const small = ['s1', 's2', 's3', 's4', 's5'].map(leaf)
    const { nodes } = layoutMindmap(node('Root', [big, ...small]), { layout: 'both' })
    const root = byText(nodes, 'Root')
    expect(byText(nodes, 'big').x).toBeGreaterThan(root.x)
    for (const s of small) expect(byText(nodes, s.text).x).toBeLessThan(root.x)
  })

  it('draws a single branch exactly like left to right', () => {
    const tree = node('Root', [node('only', [leaf('x'), leaf('y')])])
    expect(layoutMindmap(tree, { layout: 'both' })).toEqual(layoutMindmap(tree, { layout: 'lr' }))
  })

  it('links each child from the parent side that faces it', () => {
    const { nodes, edges } = layoutMindmap(node('Root', [leaf('right'), node('left', [leaf('far')])]), {
      layout: 'both',
    })
    for (const e of edges) {
      const parent = nodes[e.fromId]
      const child = nodes[e.toId]
      const dir = child.x > parent.x ? 1 : -1
      const { start, end } = pathEnds(e.d)
      expect(start[0]).toBeCloseTo(parent.x + (dir * parent.w) / 2)
      expect(start[1]).toBeCloseTo(parent.y)
      expect(end[0]).toBeCloseTo(child.x - (dir * child.w) / 2)
      expect(end[1]).toBeCloseTo(child.y)
    }
    expect(byText(nodes, 'far').x).toBeLessThan(byText(nodes, 'left').x)
  })

  it('keeps the root first, avoids overlaps and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'both' })
    expect(result.nodes[0].text).toBe('Product overview')
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
  })
})

const left = (n) => n.x - n.w / 2
const top = (n) => n.y - n.h / 2
const bottom = (n) => n.y + n.h / 2

describe('layoutMindmap — tree', () => {
  const outline = node('Root', [node('a', [leaf('a1'), leaf('a2')]), leaf('b')])

  it('indents each child one step right of its parent and aligns left edges per depth', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'tree' })
    const [root, a, a1, a2, b] = ['Root', 'a', 'a1', 'a2', 'b'].map((t) => byText(nodes, t))
    expect(left(a)).toBeCloseTo(left(root) + LAYOUT.TREE_INDENT)
    expect(left(a1)).toBeCloseTo(left(a) + LAYOUT.TREE_INDENT)
    expect(left(a2)).toBeCloseTo(left(a1))
    expect(left(b)).toBeCloseTo(left(a))
  })

  it('stacks nodes top to bottom in outline order', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'tree' })
    const order = ['Root', 'a', 'a1', 'a2', 'b'].map((t) => byText(nodes, t))
    for (let i = 1; i < order.length; i++) {
      expect(top(order[i])).toBeGreaterThanOrEqual(bottom(order[i - 1]) + LAYOUT.GAP_Y)
    }
  })

  it('drops each edge from under the parent and turns into the child from the left', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'tree' })
    expect(edges).toHaveLength(4)
    for (const e of edges) {
      const parent = nodes[e.fromId]
      const child = nodes[e.toId]
      const { start, end } = pathEnds(e.d)
      expect(start[0]).toBeCloseTo(left(parent) + LAYOUT.TREE_INDENT / 2)
      expect(start[1]).toBeCloseTo(bottom(parent))
      expect(end[0]).toBeCloseTo(left(child))
      expect(end[1]).toBeCloseTo(child.y)
    }
  })

  it('avoids overlaps and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'tree' })
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
  })
})

describe('layoutMindmap — org chart', () => {
  const outline = node('Root', [node('a', [leaf('a1'), leaf('a2')]), node('b', [leaf('b1')])])

  it('puts each depth on its own row below its parent', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'org' })
    const [root, a, b, a1, a2, b1] = ['Root', 'a', 'b', 'a1', 'a2', 'b1'].map((t) => byText(nodes, t))
    expect(a.y).toBeCloseTo(b.y)
    expect(a1.y).toBeCloseTo(b1.y)
    expect(a2.y).toBeCloseTo(b1.y)
    expect(top(a)).toBeGreaterThan(bottom(root))
    expect(top(a1)).toBeGreaterThan(bottom(a))
  })

  it('centers each parent between its first and last child', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'org' })
    const [root, a, b, a1, a2, b1] = ['Root', 'a', 'b', 'a1', 'a2', 'b1'].map((t) => byText(nodes, t))
    expect(a.x).toBeCloseTo((a1.x + a2.x) / 2)
    expect(b.x).toBeCloseTo(b1.x)
    expect(root.x).toBeCloseTo((a.x + b.x) / 2)
  })

  it('keeps a wide parent clear of its neighbours when its children are lopsided', () => {
    const lopsided = node('Root', [
      node('A parent with a rather long label', [leaf('x'), node('big', ['p', 'q', 'r', 's', 't'].map(leaf))]),
      node('Another long parent label here', [leaf('y')]),
    ])
    expectNoOverlap(layoutMindmap(lopsided, { layout: 'org' }).nodes)
  })

  it('runs edges from parent bottom to child top through one shared bus per parent', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'org' })
    expect(edges).toHaveLength(5)
    for (const e of edges) {
      const parent = nodes[e.fromId]
      const child = nodes[e.toId]
      const { start, end } = pathEnds(e.d)
      expect(start[0]).toBeCloseTo(parent.x)
      expect(start[1]).toBeCloseTo(bottom(parent))
      expect(end[0]).toBeCloseTo(child.x)
      expect(end[1]).toBeCloseTo(top(child))
      const busY = top(child) - LAYOUT.ORG_RANK_GAP / 2
      const ys = e.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1)
      if (child.x !== parent.x) expect(ys.some((y) => Math.abs(y - busY) < 0.01)).toBe(true)
    }
  })

  it('draws a lone child as a straight drop', () => {
    const { edges } = layoutMindmap(node('Root', [leaf('only')]), { layout: 'org' })
    expect(edges[0].d).not.toContain('Q')
  })

  it('keeps sibling subtrees apart and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'org' })
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
  })
})

describe('layoutMindmap — brace map', () => {
  const outline = node('Root', [node('a', [leaf('a1'), leaf('a2'), leaf('a3')]), leaf('b')])
  const right = (n) => n.x + n.w / 2
  const coords = (d) => {
    const nums = d.match(/-?\d+(\.\d+)?/g).map(Number)
    return { xs: nums.filter((_, i) => i % 2 === 0), ys: nums.filter((_, i) => i % 2 === 1) }
  }

  it('places nodes exactly like left to right', () => {
    const brace = layoutMindmap(outline, { layout: 'brace' })
    const lr = layoutMindmap(outline, { layout: 'lr' })
    expect(brace.nodes).toEqual(lr.nodes)
    expect(brace.viewBox).toEqual(lr.viewBox)
  })

  it('draws one brace per parent spanning its children, starting at the parent', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'brace' })
    expect(edges.map((e) => nodes[e.fromId].text)).toEqual(['Root', 'a'])
    const a = byText(nodes, 'a')
    const [a1, a3] = ['a1', 'a3'].map((t) => byText(nodes, t))
    const brace = edges.find((e) => e.fromId === a.id)
    const { start } = pathEnds(brace.d)
    expect(start[0]).toBeCloseTo(right(a))
    expect(start[1]).toBeCloseTo(a.y)
    const { xs, ys } = coords(brace.d)
    expect(Math.min(...ys)).toBeCloseTo(top(a1))
    expect(Math.max(...ys)).toBeCloseTo(bottom(a3))
    expect(Math.max(...xs)).toBeLessThan(left(a1))
  })

  it('links a lone child with a straight line', () => {
    const { nodes, edges } = layoutMindmap(node('Root', [leaf('only')]), { layout: 'brace' })
    expect(edges).toHaveLength(1)
    expect(edges[0].d).not.toContain('Q')
    expect(pathEnds(edges[0].d).end[0]).toBeCloseTo(left(byText(nodes, 'only')))
  })

  it('avoids overlaps and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'brace' })
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
  })
})

describe('layoutMindmap — timeline', () => {
  const outline = node('Plan', [
    node('e1', [leaf('c1'), leaf('c2')]),
    node('e2', [leaf('d1')]),
    leaf('e3'),
    leaf('e4'),
  ])
  const right = (n) => n.x + n.w / 2
  const stemX = (n) => left(n) + LAYOUT.TREE_INDENT / 2

  it('runs events along the axis in source order, alternating above and below', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'timeline' })
    const [root, e1, e2, e3, e4] = ['Plan', 'e1', 'e2', 'e3', 'e4'].map((t) => byText(nodes, t))
    expect(bottom(e1)).toBeLessThan(root.y)
    expect(top(e2)).toBeGreaterThan(root.y)
    expect(bottom(e3)).toBeLessThan(root.y)
    expect(top(e4)).toBeGreaterThan(root.y)
    expect(right(root)).toBeLessThan(left(e1))
    expect(left(e1)).toBeLessThan(left(e2))
    expect(left(e2)).toBeLessThan(left(e3))
    expect(left(e3)).toBeLessThan(left(e4))
  })

  it('grows each event outline away from the axis, indented like a tree', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'timeline' })
    const [e1, c1, c2, e2, d1] = ['e1', 'c1', 'c2', 'e2', 'd1'].map((t) => byText(nodes, t))
    expect(bottom(c1)).toBeLessThan(top(e1))
    expect(bottom(c2)).toBeLessThan(top(c1))
    expect(left(c1)).toBeCloseTo(left(e1) + LAYOUT.TREE_INDENT)
    expect(top(d1)).toBeGreaterThan(bottom(e2))
    expect(left(d1)).toBeCloseTo(left(e2) + LAYOUT.TREE_INDENT)
  })

  it('draws the axis from the root and a dot where each event stem meets it', () => {
    const { nodes, edges, markers } = layoutMindmap(outline, { layout: 'timeline' })
    const root = byText(nodes, 'Plan')
    const events = ['e1', 'e2', 'e3', 'e4'].map((t) => byText(nodes, t))
    expect(markers.map((m) => [m.x, m.y])).toEqual(events.map((e) => [stemX(e), root.y]))
    const axis = edges.find((e) => e.id === 'axis')
    expect(axis.trunk).toBe(true)
    const { start } = pathEnds(axis.d)
    expect(start).toEqual([right(root), root.y])
    const tip = arrowTip(axis.d)
    expect(tip[1]).toBe(root.y)
    expect(tip[0]).toBeGreaterThan(Math.max(...nodes.map(right)))
    expectArrow(axis.d, tip, 1)
  })

  it('links each event to its dot with a stem', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'timeline' })
    const root = byText(nodes, 'Plan')
    for (const t of ['e1', 'e2', 'e3', 'e4']) {
      const ev = byText(nodes, t)
      const stem = edges.find((e) => e.toId === ev.id)
      const { start, end } = pathEnds(stem.d)
      expect(start).toEqual([stemX(ev), root.y])
      expect(end[0]).toBeCloseTo(stemX(ev))
      expect(end[1]).toBeCloseTo(ev.y < root.y ? bottom(ev) : top(ev))
    }
  })

  it('avoids overlaps and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'timeline' })
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
  })
})

describe('layoutMindmap — fishbone', () => {
  const outline = node('Problem', [
    node('b1', [node('r1', [leaf('g1')]), leaf('r2')]),
    node('b2', [leaf('r3')]),
    leaf('b3'),
    node('b4', [leaf('r4'), leaf('r5')]),
  ])
  const right = (n) => n.x + n.w / 2
  const boneOf = (edges, n) => edges.find((e) => e.toId === n.id)

  // 直線 path 經過的點（只有 M / L 的 path）
  function segmentPoints(d, steps = 40) {
    const { start, end } = pathEnds(d)
    return Array.from({ length: steps - 1 }, (_, i) => {
      const t = (i + 1) / steps
      return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]
    })
  }
  const inside = (n, [x, y]) =>
    Math.abs(x - n.x) < n.w / 2 - 0.5 && Math.abs(y - n.y) < n.h / 2 - 0.5

  it('puts the head on the right with the spine running left from it', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'fishbone' })
    const root = byText(nodes, 'Problem')
    for (const n of nodes) expect(right(n)).toBeLessThanOrEqual(right(root))
    const spine = edges.find((e) => e.id === 'spine')
    expect(spine.trunk).toBe(true)
    const { start } = pathEnds(spine.d)
    expect(start[1]).toBe(root.y)
    expect(start[0]).toBeLessThanOrEqual(Math.min(...nodes.map(left)) + 0.01)
    const tip = arrowTip(spine.d)
    expect(tip[1]).toBe(root.y)
    expect(tip[0]).toBeLessThan(left(root))
    expect(tip[0]).toBeGreaterThan(left(root) - LAYOUT.ARROW_L)
    expectArrow(spine.d, tip, 1)
  })

  it('alternates big bones above and below, the first nearest the head', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'fishbone' })
    const root = byText(nodes, 'Problem')
    const bones = ['b1', 'b2', 'b3', 'b4'].map((t) => byText(nodes, t))
    expect(bottom(bones[0])).toBeLessThan(root.y)
    expect(top(bones[1])).toBeGreaterThan(root.y)
    expect(bottom(bones[2])).toBeLessThan(root.y)
    expect(top(bones[3])).toBeGreaterThan(root.y)
    const junctions = bones.map((b) => pathEnds(boneOf(edges, b).d).start)
    for (const [, y] of junctions) expect(y).toBe(root.y)
    expect(junctions[0][0]).toBeLessThan(left(root))
    for (let i = 1; i < junctions.length; i++) {
      expect(junctions[i][0]).toBeLessThan(junctions[i - 1][0])
    }
  })

  it('slants each big bone outward and to the left, ending at its node', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'fishbone' })
    const root = byText(nodes, 'Problem')
    for (const t of ['b1', 'b2', 'b3', 'b4']) {
      const b = byText(nodes, t)
      const { start, end } = pathEnds(boneOf(edges, b).d)
      expect(end[0]).toBeLessThan(start[0])
      expect(end[0]).toBeCloseTo(b.x)
      expect(end[1]).toBeCloseTo(b.y < root.y ? bottom(b) : top(b))
    }
  })

  it('attaches small bones to the big bone with horizontal lines, ordered outward', () => {
    const { nodes, edges } = layoutMindmap(outline, { layout: 'fishbone' })
    const root = byText(nodes, 'Problem')
    const b1 = byText(nodes, 'b1')
    const bone = pathEnds(boneOf(edges, b1).d)
    for (const t of ['r1', 'r2']) {
      const r = byText(nodes, t)
      const { start, end } = pathEnds(boneOf(edges, r).d)
      expect(start[1]).toBeCloseTo(r.y)
      expect(end[1]).toBeCloseTo(r.y)
      expect(end[0]).toBeCloseTo(right(r))
      // 起點落在大骨那條斜線上
      const t0 = (start[1] - bone.start[1]) / (bone.end[1] - bone.start[1])
      expect(start[0]).toBeCloseTo(bone.start[0] + (bone.end[0] - bone.start[0]) * t0)
    }
    const [r1, r2] = ['r1', 'r2'].map((t) => byText(nodes, t))
    expect(Math.abs(r1.y - root.y)).toBeLessThan(Math.abs(r2.y - root.y))
  })

  it('hangs deeper levels under their small bone like a tree', () => {
    const { nodes } = layoutMindmap(outline, { layout: 'fishbone' })
    const [r1, g1] = ['r1', 'g1'].map((t) => byText(nodes, t))
    expect(top(g1)).toBeGreaterThan(bottom(r1))
    expect(left(g1)).toBeCloseTo(left(r1) + LAYOUT.TREE_INDENT)
  })

  it('never runs a bone through a node, avoids overlaps and fits the viewBox', () => {
    const result = layoutMindmap(manyBranches, { layout: 'fishbone' })
    expectNoOverlap(result.nodes)
    expectViewBoxCovers(result)
    const straight = result.edges.filter((e) => !e.d.includes('Q'))
    expect(straight.length).toBeGreaterThan(0)
    for (const e of straight) {
      for (const p of segmentPoints(e.d)) {
        for (const n of result.nodes) expect(inside(n, p), `${e.id} crosses ${n.text}`).toBe(false)
      }
    }
  })
})
