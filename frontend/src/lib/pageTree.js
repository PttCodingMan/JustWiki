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

export function countDescendants(nodes, slug) {
  return countAll(findNode(nodes, slug)?.children)
}
