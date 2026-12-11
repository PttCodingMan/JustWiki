const EDGE = 4

export function scrollParent(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return null
}

/**
 * The part of the viewport an in-editor toolbar may cover: as wide as the
 * editor, as tall as what its scrolling container shows. Outside of it sit
 * the app's top bar and the page's side rail.
 */
export function toolbarBounds(editorDom) {
  const editor = editorDom.getBoundingClientRect()
  const scroller = scrollParent(editorDom)?.getBoundingClientRect()
  return {
    left: Math.max(editor.left, EDGE),
    right: Math.min(editor.right, window.innerWidth - EDGE),
    top: Math.max(scroller?.top ?? 0, 0) + EDGE,
    bottom: Math.min(scroller?.bottom ?? window.innerHeight, window.innerHeight) - EDGE,
  }
}

/**
 * Where a toolbar of `size` goes for the block at `anchor`: above it, below
 * it when there is no room above, or pinned to the top of `bounds` when the
 * block fills the visible area. Null when the block is not visible at all.
 */
export function toolbarPosition({ anchor, size, bounds, gap }) {
  if (anchor.bottom < bounds.top || anchor.top > bounds.bottom) return null
  const left = Math.max(bounds.left, Math.min(anchor.left, bounds.right - size.width))
  const above = anchor.top - size.height - gap
  if (above >= bounds.top) return { left, top: above }
  const below = anchor.bottom + gap
  if (below + size.height <= bounds.bottom) return { left, top: below }
  return { left, top: bounds.top }
}

/** Move the toolbar element next to `anchorDom`, or hide it while that block is out of view. */
export function placeToolbar(el, anchorDom, editorDom, gap) {
  const size = el.getBoundingClientRect()
  const position = toolbarPosition({
    anchor: anchorDom.getBoundingClientRect(),
    size,
    bounds: toolbarBounds(editorDom),
    gap,
  })
  el.style.visibility = position ? '' : 'hidden'
  if (!position) return
  el.style.left = `${position.left}px`
  el.style.top = `${position.top}px`
}
