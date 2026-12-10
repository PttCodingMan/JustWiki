// Integration tests for the ProseMirror plugins that sit on top of the GFM
// table schema (tooltip + paste) and the callout decorations, mounted in a
// real headless Milkdown editor.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Fragment, Slice } from '@milkdown/kit/prose/model'
import { TextSelection } from '@milkdown/kit/prose/state'
import { gfm } from '@milkdown/kit/preset/gfm'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { tableTooltip } from './tableTooltip'
import { tablePasteExpand } from './tablePasteExpand'
import { calloutDecorations } from './callout'
import { makeEditor, findNodes, giveEditorSize } from './__tests__/milkdownTestUtils'

const LABELS = {
  addRowAbove: 'Row above',
  addRowBelow: 'Row below',
  addColLeft: 'Col left',
  addColRight: 'Col right',
  deleteRow: 'Del row',
  deleteCol: 'Del col',
  deleteTable: 'Del table',
}

const TABLE_MD = 'intro\n\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n'

function tableShape(doc) {
  const t = findNodes(doc, 'table')[0]
  if (!t) return null
  const rows = []
  t.node.forEach((row) => {
    const cells = []
    row.forEach((c) => cells.push(c.textContent))
    rows.push(cells)
  })
  return rows
}

// Put the cursor inside the cell whose text equals `text`.
function selectCell(view, text) {
  let target = null
  view.state.doc.descendants((node, pos) => {
    if (target != null) return false
    if ((node.type.name === 'table_cell' || node.type.name === 'table_header') && node.textContent === text) {
      target = pos + 2
      return false
    }
    return true
  })
  if (target == null) throw new Error('no cell ' + text)
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)))
}

function selectStart(view) {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)))
}

describe('tableTooltip plugin', () => {
  let env
  let tip
  beforeEach(async () => {
    env = await makeEditor(TABLE_MD, [tableTooltip(LABELS)], { preset: [commonmark, gfm] })
    tip = document.body.querySelector('.table-tooltip')
  })
  afterEach(async () => {
    await env.destroy()
  })

  const btn = (label) => tip.querySelector(`[aria-label="${label}"]`)

  it('builds the toolbar once with grouped, labelled buttons', () => {
    expect(document.body.querySelectorAll('.table-tooltip')).toHaveLength(1)
    const buttons = tip.querySelectorAll('button')
    expect(buttons).toHaveLength(7)
    expect(tip.querySelectorAll('.table-tooltip-sep')).toHaveLength(1)
    expect(btn('Del table').classList.contains('is-danger')).toBe(true)
    expect(btn('Row above').classList.contains('is-danger')).toBe(false)
    expect(btn('Row above').title).toBe('Row above')
    // Mousedown must not steal the editor selection
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    btn('Row above').dispatchEvent(md)
    expect(md.defaultPrevented).toBe(true)
  })

  const tableDom = () => env.view.nodeDOM(findNodes(env.view.state.doc, 'table')[0].pos)
  const placeTable = (left, top) => {
    tableDom().getBoundingClientRect = () => ({ top, bottom: top + 50, left, right: left + 100, width: 100, height: 50 })
  }

  it('is hidden outside a table and shows above the table inside one', () => {
    giveEditorSize(env.view)
    placeTable(20, 100)
    expect(tip.style.display).toBe('none')
    selectCell(env.view, '1')
    expect(tip.style.display).toBe('')
    expect(tip.style.top).toBe('94px')
    expect(tip.style.left).toBe('20px')
    selectStart(env.view)
    expect(tip.style.display).toBe('none')
  })

  it('stays inside the editor and follows scroll/resize', () => {
    giveEditorSize(env.view, { left: 100, width: 600 })
    selectCell(env.view, '1')
    placeTable(5000, 100)
    window.dispatchEvent(new Event('resize'))
    expect(tip.style.top).toBe('94px')
    expect(tip.style.left).toBe('700px')
    placeTable(10, 2)
    document.dispatchEvent(new Event('scroll'))
    // No room above the table: goes below it, and not left of the editor
    expect(tip.style.top).toBe('58px')
    expect(tip.style.left).toBe('100px')
    // When hidden, scroll does not reposition
    selectStart(env.view)
    placeTable(30, 400)
    window.dispatchEvent(new Event('resize'))
    expect(tip.style.top).toBe('58px')
  })

  it('goes out of sight while the table is scrolled out of view', () => {
    giveEditorSize(env.view)
    selectCell(env.view, '1')
    placeTable(20, -300)
    document.dispatchEvent(new Event('scroll'))
    expect(tip.style.visibility).toBe('hidden')
    placeTable(20, 100)
    document.dispatchEvent(new Event('scroll'))
    expect(tip.style.visibility).toBe('')
  })

  it('Escape closes the toolbar until the cursor moves to another cell', () => {
    giveEditorSize(env.view)
    placeTable(20, 100)
    selectCell(env.view, '1')
    const focus = vi.spyOn(env.view, 'focus')
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(env.view.someProp('handleKeyDown', (f) => f(env.view, event))).toBe(true)
    expect(tip.style.display).toBe('none')
    expect(focus).toHaveBeenCalled()

    env.view.dispatch(env.view.state.tr.insertText('x'))
    expect(tip.style.display).toBe('none')
    selectCell(env.view, '2')
    expect(tip.style.display).toBe('')

    // Escape from a focused toolbar button does the same
    btn('Row above').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(tip.style.display).toBe('none')
  })

  it('leaves Escape alone outside a table', () => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(env.view.someProp('handleKeyDown', (f) => f(env.view, event))).toBeFalsy()
  })

  it('hides when the table has no element DOM', () => {
    const spy = vi.spyOn(env.view, 'nodeDOM').mockReturnValue(document.createTextNode('x'))
    selectCell(env.view, '1')
    expect(tip.style.display).toBe('none')
    spy.mockReturnValue(null)
    selectCell(env.view, '2')
    expect(tip.style.display).toBe('none')
    spy.mockRestore()
  })

  it('skips updates during IME composition', () => {
    Object.defineProperty(env.view, 'composing', { configurable: true, get: () => true })
    selectCell(env.view, '1')
    expect(tip.style.display).toBe('none')
    delete env.view.composing
    selectCell(env.view, '2')
    expect(tip.style.display).toBe('')
  })

  it('adds rows and columns around the cursor cell', () => {
    const focus = vi.spyOn(env.view, 'focus')
    selectCell(env.view, '1')
    btn('Row above').click()
    expect(tableShape(env.view.state.doc)).toEqual([['a', 'b'], ['', ''], ['1', '2'], ['3', '4']])
    selectCell(env.view, '3')
    btn('Row below').click()
    expect(tableShape(env.view.state.doc)).toEqual([['a', 'b'], ['', ''], ['1', '2'], ['3', '4'], ['', '']])
    selectCell(env.view, '2')
    btn('Col left').click()
    expect(tableShape(env.view.state.doc)[2]).toEqual(['1', '', '2'])
    selectCell(env.view, '2')
    btn('Col right').click()
    expect(tableShape(env.view.state.doc)[2]).toEqual(['1', '', '2', ''])
    expect(focus).toHaveBeenCalledTimes(4)
  })

  it('deletes rows, columns and the whole table', () => {
    selectCell(env.view, '3')
    btn('Del row').click()
    expect(tableShape(env.view.state.doc)).toEqual([['a', 'b'], ['1', '2']])
    selectCell(env.view, 'b')
    btn('Del col').click()
    expect(tableShape(env.view.state.doc)).toEqual([['a'], ['1']])
    selectCell(env.view, '1')
    btn('Del table').click()
    expect(tableShape(env.view.state.doc)).toBeNull()
    expect(tip.style.display).toBe('none')
  })

  it('does nothing when clicked with the cursor outside any table', () => {
    const focus = vi.spyOn(env.view, 'focus')
    const before = env.view.state.doc
    selectStart(env.view)
    btn('Del table').click()
    expect(env.view.state.doc.eq(before)).toBe(true)
    expect(focus).not.toHaveBeenCalled()
  })

  it('removes the toolbar and listeners when the editor is destroyed', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    await env.editor.destroy()
    expect(document.body.querySelector('.table-tooltip')).toBeNull()
    expect(removeSpy.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['scroll', 'resize']))
    removeSpy.mockRestore()
  })
})

describe('tablePasteExpand plugin', () => {
  let env
  beforeEach(async () => {
    env = await makeEditor(TABLE_MD, [tablePasteExpand], { preset: [commonmark, gfm] })
  })
  afterEach(async () => {
    await env.destroy()
  })

  const paste = (slice) =>
    env.view.someProp('handlePaste', (f) => f(env.view, new Event('paste'), slice))

  function rowsSlice(rows) {
    const { schema } = env
    const rowNodes = rows.map((cells) =>
      schema.nodes.table_row.create(
        null,
        cells.map((t) => schema.nodes.table_cell.create(null, schema.nodes.paragraph.create(null, t ? schema.text(t) : null))),
      ),
    )
    return new Slice(Fragment.from(rowNodes), 1, 1)
  }

  it('lets plain text pastes through outside a table', () => {
    selectStart(env.view)
    const slice = new Slice(Fragment.from(env.schema.nodes.paragraph.create(null, env.schema.text('x'))), 0, 0)
    expect(paste(slice)).toBeFalsy()
  })

  it('lets a single copied cell paste as text', () => {
    selectStart(env.view)
    expect(paste(rowsSlice([['only']]))).toBeFalsy()
  })

  it('wraps pasted rows in a valid standalone table', () => {
    // Paste into an empty paragraph after the intro
    const { view, schema } = env
    view.dispatch(view.state.tr.insert(0, schema.nodes.paragraph.create()))
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)))
    expect(paste(rowsSlice([['h1', 'h2'], ['v1']]))).toBe(true)
    const tables = findNodes(view.state.doc, 'table')
    expect(tables).toHaveLength(2)
    const rows = []
    tables[0].node.forEach((r) => {
      const cells = []
      r.forEach((c) => cells.push(c.textContent))
      rows.push({ type: r.type.name, cells })
    })
    expect(rows).toEqual([
      { type: 'table_header_row', cells: ['h1', 'h2'] },
      { type: 'table_row', cells: ['v1', ''] },
    ])
  })

  it('routes pastes inside a table through prosemirror-tables', () => {
    selectCell(env.view, '1')
    expect(paste(rowsSlice([['x', 'y']]))).toBe(true)
    expect(tableShape(env.view.state.doc)).toEqual([['a', 'b'], ['x', 'y'], ['3', '4']])
  })
})

describe('calloutDecorations plugin', () => {
  it('opens a page that starts with a callout looking like the page until someone types', async () => {
    const env = await makeEditor(':::info\nhello\n:::', [calloutDecorations])
    const dom = env.view.dom
    env.view.dispatch(env.view.state.tr.setSelection(TextSelection.create(env.view.state.doc, 1)))
    expect(dom.querySelector('.callout-editor-title')?.textContent).toContain('Info')
    expect([...dom.querySelectorAll('.callout-marker')].every((el) => el.classList.contains('callout-marker-hidden'))).toBe(true)

    env.view.dom.dispatchEvent(new FocusEvent('focus'))
    expect(dom.querySelector('.callout-editor-title')).toBeNull()
    await env.destroy()
  })

  it('shows callouts like the viewer, and the raw markers only where the cursor is', async () => {
    const env = await makeEditor('plain\n\n:::info\nhello\n:::', [calloutDecorations])
    env.view.dom.dispatchEvent(new FocusEvent('focus'))
    const dom = env.view.dom
    expect(dom.querySelector('p.callout-block.callout-info.callout-block-first.callout-block-last')).not.toBeNull()
    // Cursor elsewhere: a label like the viewer's, markers tucked away
    env.view.dispatch(env.view.state.tr.setSelection(TextSelection.create(env.view.state.doc, 2)))
    expect(dom.querySelector('.callout-editor-title')?.textContent).toContain('Info')
    expect([...dom.querySelectorAll('.callout-marker')].every((el) => el.classList.contains('callout-marker-hidden'))).toBe(true)

    // Cursor on the opening marker: it shows as text again and the label steps aside
    const open = env.view.state.doc.firstChild.nodeSize + 2
    env.view.dispatch(env.view.state.tr.setSelection(TextSelection.create(env.view.state.doc, open)))
    expect(dom.querySelector('.callout-editor-title')).toBeNull()
    const shown = [...dom.querySelectorAll('.callout-marker:not(.callout-marker-hidden)')]
    expect(shown.map((el) => el.textContent)).toEqual([':::info'])

    // Turning the opener into an unknown type drops the decoration
    const start = env.view.state.doc.firstChild.nodeSize + 1
    env.view.dispatch(env.view.state.tr.insertText('x', start + 3, start + 7))
    expect(dom.querySelector('.callout-block')).toBeNull()
    await env.destroy()
  })
})
