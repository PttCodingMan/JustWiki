import { describe, it, expect } from 'vitest'
import { countDescendants } from './pageTree'

const tree = [
  { slug: 'solo', children: [] },
  { slug: 'root', children: [
    { slug: 'a', children: [{ slug: 'a1', children: [] }, { slug: 'a2' }] },
    { slug: 'b', children: [] },
  ] },
]

describe('countDescendants', () => {
  it('counts every page below the slug at any depth', () => {
    expect(countDescendants(tree, 'root')).toBe(4)
    expect(countDescendants(tree, 'a')).toBe(2)
  })

  it('is zero for a leaf or a slug missing from the tree', () => {
    expect(countDescendants(tree, 'solo')).toBe(0)
    expect(countDescendants(tree, 'a2')).toBe(0)
    expect(countDescendants(tree, 'nope')).toBe(0)
    expect(countDescendants([], 'root')).toBe(0)
  })
})
