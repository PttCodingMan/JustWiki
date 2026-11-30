import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { DOMParser as PMDOMParser, DOMSerializer } from '@milkdown/kit/prose/model'
import { NodeSelection } from '@milkdown/kit/prose/state'
import { math, mathBlockView, mathInlineView } from './math'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

const MD = 'Inline $a+b$ here.\n\n$$\nx^2\n$$\n'

let env
beforeAll(async () => {
  env = await makeEditor(MD, [math])
})
afterAll(async () => {
  await env.destroy()
})

// Tests mutate the shared editor's math values; put them back afterwards.
function resetDoc() {
  const { view } = env
  const block = findNodes(view.state.doc, 'math_block')[0]
  const inline = findNodes(view.state.doc, 'math_inline')[0]
  let tr = view.state.tr
  if (block) tr = tr.setNodeMarkup(block.pos, undefined, { value: 'x^2' })
  if (inline) tr = tr.setNodeMarkup(inline.pos, undefined, { value: 'a+b' })
  view.dispatch(tr)
}

afterEach(() => resetDoc())

describe('math schema', () => {
  it('parses $..$ and $$..$$ into math nodes', () => {
    const { view } = env
    expect(findNodes(view.state.doc, 'math_inline')[0].node.attrs.value).toBe('a+b')
    expect(findNodes(view.state.doc, 'math_block')[0].node.attrs.value).toBe('x^2')
  })

  it('serializes math nodes back to markdown', () => {
    const md = env.serialize()
    expect(md).toContain('$a+b$')
    expect(md).toContain('$$\nx^2\n$$')
  })

  it('toDOM renders KaTeX and keeps the source in data-value', () => {
    const { schema } = env
    const ser = DOMSerializer.fromSchema(schema)
    const block = ser.serializeNode(schema.nodes.math_block.create({ value: 'y' }))
    expect(block.tagName).toBe('DIV')
    expect(block.dataset.type).toBe('math_block')
    expect(block.dataset.value).toBe('y')
    expect(block.querySelector('.katex-display')).not.toBeNull()
    const inline = ser.serializeNode(schema.nodes.math_inline.create({ value: 'z' }))
    expect(inline.tagName).toBe('SPAN')
    expect(inline.className).toBe('math-inline-node')
    expect(inline.querySelector('.katex')).not.toBeNull()
  })

  it('toDOM tolerates a null value', () => {
    const { schema } = env
    const ser = DOMSerializer.fromSchema(schema)
    const el = ser.serializeNode(schema.nodes.math_inline.create({ value: null }))
    expect(el.dataset.value).toBe('')
    const blk = ser.serializeNode(schema.nodes.math_block.create({ value: null }))
    expect(blk.dataset.value).toBe('')
  })

  it('falls back to plain text when KaTeX throws', () => {
    const { schema } = env
    const ser = DOMSerializer.fromSchema(schema)
    // KaTeX refuses non-string input outright (throwOnError only covers parse errors).
    const el = ser.serializeNode(schema.nodes.math_inline.create({ value: 42 }))
    expect(el.textContent).toBe('42')
  })

  it('parseDOM reads the value back from data attributes', () => {
    const { schema } = env
    const dom = document.createElement('div')
    dom.innerHTML =
      '<div data-type="math_block" data-value="\\int x"></div>' +
      '<p>t <span data-type="math_inline" data-value="k"></span></p>' +
      '<div data-type="math_block"></div>'
    const doc = PMDOMParser.fromSchema(schema).parse(dom)
    expect(findNodes(doc, 'math_block').map((n) => n.node.attrs.value)).toEqual(['\\int x', ''])
    expect(findNodes(doc, 'math_inline')[0].node.attrs.value).toBe('k')
  })

  it('round-trips null-valued nodes as empty math', () => {
    const { schema } = env
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.math_block.create({ value: null }),
      schema.nodes.paragraph.create(null, [schema.nodes.math_inline.create({ value: null })]),
    ])
    expect(() => env.serialize(doc)).not.toThrow()
  })
})

// The node views are exposed on the $view plugins once an editor has run
// them. We drive them directly against the live editor view.
function blockView(getPos = () => findNodes(env.view.state.doc, 'math_block')[0].pos) {
  const { node } = findNodes(env.view.state.doc, 'math_block')[0]
  return mathBlockView.view(node, env.view, getPos)
}

function inlineView(getPos = () => findNodes(env.view.state.doc, 'math_inline')[0].pos) {
  const { node } = findNodes(env.view.state.doc, 'math_inline')[0]
  return mathInlineView.view(node, env.view, getPos)
}

function key(target, k, opts = {}) {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts })
  target.dispatchEvent(ev)
  return ev
}

describe('math node view', () => {
  it('exposes view factories after the editor ran the plugins', () => {
    expect(typeof mathBlockView.view).toBe('function')
    expect(typeof mathInlineView.view).toBe('function')
  })

  it('registers the views under the math node names so the editor uses them', () => {
    // Regression: passing the $nodeSchema composite registered both views
    // under `undefined`, so math was never click-to-edit in the editor.
    const views = env.view.someProp('nodeViews')
    expect(Object.keys(views)).toEqual(expect.arrayContaining(['math_block', 'math_inline']))
    const mounted = env.view.dom.querySelector('.math-block-node')
    expect(mounted).not.toBeNull()
    expect(mounted.contentEditable).toBe('false')
    expect(env.view.dom.querySelector('.math-inline-node')).not.toBeNull()
  })

  it('a pending focus is dropped if the view was destroyed first', async () => {
    const nv = blockView()
    document.body.appendChild(nv.dom)
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    nv.destroy()
    await new Promise((r) => requestAnimationFrame(r))
    nv.dom.remove()
  })

  it('paints rendered math and a placeholder when empty', () => {
    const nv = blockView()
    expect(nv.dom.tagName).toBe('DIV')
    expect(nv.dom.contentEditable).toBe('false')
    expect(nv.dom.querySelector('.math-render .katex-display')).not.toBeNull()
    expect(nv.dom.dataset.value).toBe('x^2')

    const empty = mathBlockView.view(env.schema.nodes.math_block.create({ value: '' }), env.view, () => null)
    expect(empty.dom.querySelector('.math-empty').textContent).toMatch(/empty math block/)
    const emptyInline = mathInlineView.view(env.schema.nodes.math_inline.create({}), env.view, () => null)
    expect(emptyInline.dom.tagName).toBe('SPAN')
    expect(emptyInline.dom.querySelector('.math-empty').textContent).toBe('(empty math)')
  })

  it('mousedown opens a textarea editor, Escape cancels', async () => {
    const focus = vi.spyOn(env.view, 'focus')
    const nv = blockView()
    document.body.appendChild(nv.dom)
    expect(nv.stopEvent()).toBe(false)
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    nv.dom.dispatchEvent(md)
    expect(md.defaultPrevented).toBe(true)
    const ta = nv.dom.querySelector('textarea')
    expect(ta.className).toBe('math-block-editor')
    expect(ta.value).toBe('x^2')
    expect(ta.rows).toBe(2)
    expect(nv.stopEvent()).toBe(true)
    // A second mousedown while editing is ignored
    const md2 = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    nv.dom.dispatchEvent(md2)
    expect(md2.defaultPrevented).toBe(false)
    await new Promise((r) => requestAnimationFrame(r))
    expect(document.activeElement).toBe(ta)

    // Typing multiline content grows the block editor
    ta.value = 'a\nb\nc\nd'
    ta.dispatchEvent(new Event('input'))
    expect(ta.rows).toBe(4)

    const esc = key(ta, 'Escape')
    expect(esc.defaultPrevented).toBe(true)
    expect(nv.dom.querySelector('textarea')).toBeNull()
    expect(nv.dom.querySelector('.math-render')).not.toBeNull()
    expect(focus).toHaveBeenCalled()
    focus.mockRestore()
    nv.destroy()
    nv.dom.remove()
  })

  it('Ctrl+Enter commits a changed block value to the document', () => {
    const nv = blockView()
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    const ta = nv.dom.querySelector('textarea')
    ta.value = 'y^3'
    // Plain Enter inside a block editor keeps editing (newlines allowed)
    expect(key(ta, 'Enter').defaultPrevented).toBe(false)
    const ev = key(ta, 'Enter', { ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(findNodes(env.view.state.doc, 'math_block')[0].node.attrs.value).toBe('y^3')
    expect(nv.stopEvent()).toBe(false)
  })

  it('Meta+Enter with an unchanged value repaints without dispatching', () => {
    const dispatch = vi.spyOn(env.view, 'dispatch')
    const nv = blockView()
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    key(nv.dom.querySelector('textarea'), 'Enter', { metaKey: true })
    expect(dispatch).not.toHaveBeenCalled()
    expect(nv.dom.querySelector('.math-render')).not.toBeNull()
    dispatch.mockRestore()
  })

  it('commits locally when the node has no position', () => {
    const dispatch = vi.spyOn(env.view, 'dispatch')
    const nv = blockView(null)
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    const ta = nv.dom.querySelector('textarea')
    ta.value = 'q'
    ta.dispatchEvent(new Event('blur'))
    expect(dispatch).not.toHaveBeenCalled()
    expect(nv.dom.dataset.value).toBe('q')
    dispatch.mockRestore()
  })

  it('blur commits the edit', () => {
    const nv = inlineView()
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    const ta = nv.dom.querySelector('textarea')
    expect(ta.className).toBe('math-inline-editor')
    // Inline editors don't resize on input
    ta.value = 'c\nd'
    ta.dispatchEvent(new Event('input'))
    ta.value = 'c+d'
    ta.dispatchEvent(new Event('blur'))
    expect(findNodes(env.view.state.doc, 'math_inline')[0].node.attrs.value).toBe('c+d')
  })

  it('inline Enter commits; other keys are left alone', () => {
    const nv = inlineView()
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    const ta = nv.dom.querySelector('textarea')
    expect(key(ta, 'a').defaultPrevented).toBe(false)
    ta.value = 'e'
    expect(key(ta, 'Enter').defaultPrevented).toBe(true)
    expect(findNodes(env.view.state.doc, 'math_inline')[0].node.attrs.value).toBe('e')
    // blur after commit does nothing (no longer editing)
    const dispatch = vi.spyOn(env.view, 'dispatch')
    ta.dispatchEvent(new Event('blur'))
    expect(dispatch).not.toHaveBeenCalled()
    dispatch.mockRestore()
  })

  it('update() accepts only its own node type and syncs the value', async () => {
    const nv = blockView()
    const { schema } = env
    expect(nv.update(schema.nodes.math_inline.create({ value: 'x' }))).toBe(false)
    expect(nv.update(schema.nodes.math_block.create({ value: 'x^2' }))).toBe(true)
    expect(nv.update(schema.nodes.math_block.create({ value: 'w' }))).toBe(true)
    expect(nv.dom.dataset.value).toBe('w')
    // null value becomes empty string
    expect(nv.update(schema.nodes.math_block.create({ value: null }))).toBe(true)
    expect(nv.dom.querySelector('.math-empty')).not.toBeNull()

    // While editing, the textarea follows external updates instead of repainting
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    nv.update(schema.nodes.math_block.create({ value: 'ext' }))
    expect(nv.dom.querySelector('textarea').value).toBe('ext')
    expect(nv.ignoreMutations()).toBe(true)
    // Let the deferred focus() run before tearing down (see report: the rAF
    // callback dereferences the editor without a null check).
    await new Promise((r) => requestAnimationFrame(r))
    nv.destroy()
    // After destroy the editor ref is dropped; updates while "editing" are a no-op
    expect(nv.update(schema.nodes.math_block.create({ value: 'later' }))).toBe(true)
  })

  it('block node with existing newlines sizes the textarea', () => {
    const { schema } = env
    const nv = mathBlockView.view(schema.nodes.math_block.create({ value: 'a\nb\nc' }), env.view, () => null)
    nv.dom.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    expect(nv.dom.querySelector('textarea').rows).toBe(3)
  })

  it('math nodes are atoms that can be node-selected', () => {
    const { view } = env
    const pos = findNodes(view.state.doc, 'math_block')[0].pos
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
    expect(view.state.selection.node.type.name).toBe('math_block')
  })
})
