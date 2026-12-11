// Helpers for tests that need a real (headless) Milkdown editor: build one
// with only the plugins under test, then drive it through ProseMirror APIs.
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx, schemaCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'

// jsdom has no layout: Range lacks getClientRects/getBoundingClientRect, which
// ProseMirror needs for coordsAtPos / scrollIntoView. Provide zero rects.
const ZERO_RECT = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 }
if (typeof Range !== 'undefined') {
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => []
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => ZERO_RECT
}

export async function makeEditor(markdown, plugins = [], { preset = [commonmark] } = {}) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  let builder = Editor.make().config((ctx) => {
    ctx.set(rootCtx, root)
    ctx.set(defaultValueCtx, markdown)
  })
  for (const p of [...preset, ...plugins]) builder = builder.use(p)
  const editor = await builder.create()
  const view = editor.action((ctx) => ctx.get(editorViewCtx))
  const schema = editor.action((ctx) => ctx.get(schemaCtx))
  const serialize = (doc = view.state.doc) => editor.action((ctx) => ctx.get(serializerCtx)(doc))
  const destroy = async () => {
    await editor.destroy()
    root.remove()
  }
  return { editor, view, schema, root, serialize, destroy }
}

// Simulate typing: each character goes through handleTextInput first (so
// input rules fire), falling back to a plain insert like the browser would.
export function typeText(view, text) {
  for (const ch of text) {
    const { from, to } = view.state.selection
    const deflt = () => view.state.tr.insertText(ch, from, to)
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, ch, deflt))
    if (!handled) view.dispatch(deflt())
  }
}

// Collect every node of the given type name in document order.
export function findNodes(doc, name) {
  const out = []
  doc.descendants((node, pos) => {
    if (node.type.name === name) out.push({ node, pos })
  })
  return out
}

// jsdom lays nothing out, so the editor has a zero-size box; toolbars that
// stay inside the editor need it to have one.
export function giveEditorSize(view, { left = 0, top = 0, width = 1000, height = 700 } = {}) {
  view.dom.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height })
}
