function countAll(nodes) {
  return (nodes || []).reduce((sum, n) => sum + 1 + countAll(n.children), 0)
}

function findNode(nodes, slug) {
  for (const n of nodes || []) {
    if (n.slug === slug) return n
    const hit = findNode(n.children, slug)
    if (hit) return hit
  }
  return null
}

export function flattenTree(nodes, depth = 0, out = []) {
  for (const node of nodes || []) {
    out.push({ slug: node.slug, title: node.title, depth })
    flattenTree(node.children, depth + 1, out)
  }
  return out
}

export function countDescendants(nodes, slug) {
  return countAll(findNode(nodes, slug)?.children)
}

export function isGuidePage(nodes, slug) {
  return Boolean(findNode(nodes, slug)?.is_guide)
}
