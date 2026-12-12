// Full-mount tests for the Milkdown-based Editor component. Milkdown runs
// fine headless in jsdom; we grab the live EditorView by wrapping
// `Editor.make` and drive it through ProseMirror transactions and props.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { render, waitFor, act, cleanup, fireEvent, screen } from '@testing-library/react'
import { createRef } from 'react'
import { Editor as MilkdownEditor, editorViewCtx } from '@milkdown/kit/core'
import { TextSelection, NodeSelection } from '@milkdown/kit/prose/state'
import { findNodes } from './__tests__/milkdownTestUtils'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

import api from '../../api/client'
import Editor from './Editor'
import { insertMermaid } from './slashBlocks'

const PAGES = [
  { slug: 'aaa11111', title: 'Alpha' },
  { slug: 'bbb22222', title: 'Beta' },
  { slug: 'ccc33333', title: 'Alpine <b>' },
]

// jsdom lacks scrollIntoView (used to keep the active slash item visible).
Element.prototype.scrollIntoView ??= function scrollIntoView() {}

const made = []
const origMake = MilkdownEditor.make
beforeAll(() => {
  MilkdownEditor.make = function make(...args) {
    const ed = origMake.apply(this, args)
    made.push(ed)
    return ed
  }
})
afterAll(() => {
  MilkdownEditor.make = origMake
})

let mentionResponses
beforeEach(() => {
  vi.clearAllMocks()
  mentionResponses = {
    '/users/search': { data: [{ username: 'alice', display_name: 'Alice A' }, { username: 'al<x>', display_name: null }] },
    '/users/mentionable': {
      data: {
        users: [{ username: 'amy', display_name: 'Amy' }],
        groups: [{ name: 'admins', description: 'Admin & co' }, { name: 'all' }],
      },
    },
  }
  api.get.mockImplementation((url) => {
    if (url === '/pages') return Promise.resolve({ data: { pages: PAGES } })
    if (mentionResponses[url]) return Promise.resolve(mentionResponses[url])
    return Promise.reject(new Error('unexpected ' + url))
  })
})
afterEach(() => {
  cleanup()
})

async function mount(props = {}) {
  const ref = createRef()
  const utils = render(<Editor ref={ref} defaultValue="hello" changeDelay={0} {...props} />)
  await waitFor(() => expect(ref.current.getMarkdown()).not.toBeNull())
  const editor = made.at(-1)
  const view = editor.action((ctx) => ctx.get(editorViewCtx))
  // jsdom never gives the editor real focus; the slash provider requires it.
  view.hasFocus = () => true
  // Let WikilinkMenu.loadPages() settle.
  await act(async () => {})
  return { ...utils, ref, editor, view }
}

// Replace the doc with a single paragraph (or the given block nodes) and put
// the cursor at the end of the first textblock.
function setParagraph(view, text) {
  const { schema } = view.state
  const para = schema.nodes.paragraph.create(null, text ? schema.text(text) : null)
  const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, para)
  tr.setSelection(TextSelection.create(tr.doc, 1 + para.content.size))
  view.dispatch(tr)
}

function typeAtCursor(view, text) {
  view.dispatch(view.state.tr.insertText(text))
}

function keydown(view, key, opts = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts })
  const handled = view.someProp('handleKeyDown', (f) => f(view, event)) || false
  return { handled, event }
}

// Run only one plugin's handleKeyDown (by PluginKey name prefix), so "passes
// through" assertions are not masked by the keymap plugins that follow it.
function pluginKeydown(view, keyPrefix, key, opts = {}) {
  const plugin = view.state.plugins.find((p) => p.key.startsWith(keyPrefix))
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts })
  return plugin.props.handleKeyDown(view, event)
}

const wikiMenu = () => document.body.querySelector('.wikilink-menu:not(.mention-menu)')
const mentionMenu = () => document.body.querySelector('.mention-menu')
const slashMenu = () => document.body.querySelector('.slash-menu')
const drawnLabels = (container) =>
  [...container.querySelectorAll('.mindmap-node-view svg[role="img"] text')].map((el) => el.textContent)

describe('Editor imperative handle', () => {
  it('is inert before the editor finishes initializing', () => {
    const ref = createRef()
    render(<Editor ref={ref} defaultValue="x" />)
    expect(ref.current.getMarkdown()).toBeNull()
    expect(() => ref.current.insertText('y')).not.toThrow()
    expect(() => ref.current.focus()).not.toThrow()
    expect(() => ref.current.insertMindmap({ content: '# A', layout: 'lr' })).not.toThrow()
    expect(() => ref.current.updateMindmap('0', { content: '# A', layout: 'lr' })).not.toThrow()
  })

  it('exposes getMarkdown, insertText and focus', async () => {
    const { ref, view } = await mount({ defaultValue: '# Title\n\nbody' })
    expect(ref.current.getMarkdown().trim()).toBe('# Title\n\nbody')
    setParagraph(view, 'abc')
    act(() => ref.current.insertText(' def'))
    expect(ref.current.getMarkdown().trim()).toBe('abc def')
    const focus = vi.spyOn(view, 'focus')
    ref.current.focus()
    expect(focus).toHaveBeenCalled()
  })

  it('saves a labelled wikilink in a table cell with an escaped pipe, so the row keeps its columns', async () => {
    const md = '| Page | Note |\n| --- | --- |\n| [[aaa11111\\|Alpha]] | ![[bbb22222\\|Be\\|ta]] |\n\nsee [[ccc33333|Alpine]]'
    const { ref } = await mount({ defaultValue: md })
    const out = ref.current.getMarkdown()
    expect(out).toContain('[[aaa11111\\|Alpha]]')
    expect(out).toContain('![[bbb22222\\|Be\\|ta]]')
    expect(out).toContain('see [[ccc33333|Alpine]]')
  })

  it('renders custom nodes from markdown', async () => {
    const { container } = await mount({ defaultValue: 'see [[aaa11111|Alpha]] @bob $x$\n\n:::tip\nhi\n:::' })
    expect(container.querySelector('a.wikilink-node').textContent).toBe('Alpha')
    expect(container.querySelector('.mention-user').textContent).toBe('@bob')
    expect(container.querySelector('.math-inline-node')).not.toBeNull()
    expect(container.querySelector('.callout-tip')).not.toBeNull()
  })
})

describe('Editor mindmap blocks', () => {
  it('keeps the layout of an existing mindmap fence when saving', async () => {
    const { ref } = await mount({ defaultValue: '```mindmap radial\n# Root\n## A\n```' })
    expect(ref.current.getMarkdown().trim()).toBe('```mindmap radial\n# Root\n## A\n```')
  })

  it('inserts a mindmap block at the cursor', async () => {
    const { ref, view } = await mount()
    setParagraph(view, '')
    act(() => ref.current.insertMindmap({ content: '# Plan\n## Build', layout: 'rl' }))
    expect(ref.current.getMarkdown().trim()).toBe('```mindmap rl\n# Plan\n## Build\n```')
  })

  it('draws mindmap blocks instead of showing their source', async () => {
    const { container } = await mount({ defaultValue: 'Intro\n\n```mindmap radial\n# Root\n## A\n```' })
    await waitFor(() => expect(drawnLabels(container)).toEqual(['Root', 'A']))
    expect(container.querySelector('.milkdown').textContent).not.toContain('# Root')
  })

  it('leaves room to write after a page that is only a mindmap, without reporting a change', async () => {
    const onChange = vi.fn()
    const { view } = await mount({ defaultValue: '```mindmap\n# Root\n## A\n```', onChange })
    expect(view.state.doc.lastChild.type.name).toBe('paragraph')
    await new Promise((r) => setTimeout(r, 30))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('draws an inserted mindmap right away', async () => {
    const { ref, view, container } = await mount()
    setParagraph(view, '')
    act(() => ref.current.insertMindmap({ content: '# New\n## Leaf', layout: 'lr' }))
    await waitFor(() => expect(drawnLabels(container)).toEqual(['New', 'Leaf']))
  })

  it('asks to edit the clicked mindmap and writes the result back to it', async () => {
    const onMindmapEdit = vi.fn()
    const { ref, container } = await mount({
      defaultValue: '```mindmap\n# A\n## A1\n```\n\n```mindmap rl\n# B\n## B1\n```',
      onMindmapEdit,
    })
    await waitFor(() => expect(container.querySelectorAll('.mindmap-node-view svg[role="img"]')).toHaveLength(2))
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit mindmap' })[1])
    expect(onMindmapEdit).toHaveBeenCalledWith(expect.any(String), { content: '# B\n## B1', layout: 'rl' })
    // 點過的圖保持選取，關掉視窗後可以直接按 Backspace 刪掉
    const editorView = made.at(-1).action((ctx) => ctx.get(editorViewCtx))
    expect(editorView.state.selection.node?.textContent).toBe('# B\n## B1')

    const [id] = onMindmapEdit.mock.calls[0]
    act(() => ref.current.updateMindmap(id, { content: '# C', layout: 'radial' }))
    expect(ref.current.getMarkdown().trim()).toBe('```mindmap\n# A\n## A1\n```\n\n```mindmap radial\n# C\n```')
  })
})

describe('Editor change emission', () => {
  it('emits debounced markdown for user edits only', async () => {
    const onChange = vi.fn()
    const { view } = await mount({ onChange })
    // Non-history transactions are ignored
    view.dispatch(view.state.tr.insertText('!', 1).setMeta('addToHistory', false))
    // Selection-only transactions are ignored
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
    await new Promise((r) => setTimeout(r, 20))
    expect(onChange).not.toHaveBeenCalled()

    view.dispatch(view.state.tr.insertText('X', 1))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(onChange.mock.calls[0][0].trim()).toBe('X!hello')
  })

  it('does not emit when the document returns to the last emitted state', async () => {
    const onChange = vi.fn()
    const { view } = await mount({ onChange, changeDelay: 30 })
    view.dispatch(view.state.tr.insertText('X', 1))
    view.dispatch(view.state.tr.delete(1, 2))
    await new Promise((r) => setTimeout(r, 80))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('defers emission while an IME composition is active', async () => {
    const onChange = vi.fn()
    const { view } = await mount({ onChange })
    Object.defineProperty(view, 'composing', { configurable: true, get: () => true })
    view.dispatch(view.state.tr.insertText('中', 1))
    await new Promise((r) => setTimeout(r, 20))
    expect(onChange).not.toHaveBeenCalled()
    delete view.composing
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange.mock.calls[0][0]).toContain('中hello')
  })

  it('uses the latest onChange prop', async () => {
    const first = vi.fn()
    const second = vi.fn()
    const ref = createRef()
    const { rerender } = render(<Editor ref={ref} defaultValue="a" onChange={first} changeDelay={0} />)
    await waitFor(() => expect(ref.current.getMarkdown()).not.toBeNull())
    rerender(<Editor ref={ref} defaultValue="a" onChange={second} changeDelay={0} />)
    act(() => ref.current.insertText('b'))
    await waitFor(() => expect(second).toHaveBeenCalled())
    expect(first).not.toHaveBeenCalled()
  })
})

describe('Editor slash menu', () => {
  async function openSlash(view, query = '') {
    setParagraph(view, '')
    typeAtCursor(view, '/' + query)
    await waitFor(() => expect(slashMenu().dataset.show).toBe('true'))
    return slashMenu()
  }

  const items = () => [...slashMenu().querySelectorAll('.slash-menu-item')]
  const clickItem = (label) => {
    const el = items().find((i) => i.querySelector('.slash-menu-label').textContent === label)
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  }

  it('shows every command for a bare slash and filters by query', async () => {
    const { view } = await mount()
    await openSlash(view)
    expect(items()).toHaveLength(18)
    // The code-block icon is the literal text </>, not swallowed as markup
    const codeRow = items().find((el) => el.textContent.includes('Code Block'))
    expect(codeRow.querySelector('.slash-menu-icon').textContent).toBe('</>')
    expect(items()[0].classList.contains('active')).toBe(true)
    typeAtCursor(view, 'call')
    await waitFor(() => expect(items()).toHaveLength(5))
    // Matching by id works too
    setParagraph(view, '')
    typeAtCursor(view, '/callout-tip')
    await waitFor(() => expect(items().map((i) => i.textContent)).toEqual([expect.stringContaining('Tip Callout')]))
  })

  it('says so when a short command query matches nothing, without taking Enter', async () => {
    const { view } = await mount()
    await openSlash(view)
    typeAtCursor(view, 'zzzzqqq')
    await waitFor(() => expect(slashMenu().textContent).toContain('No matching command'))
    expect(slashMenu().dataset.show).toBe('true')
    expect(items()).toHaveLength(0)
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'Enter')).toBe(false)
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'ArrowDown')).toBe(false)
    expect(keydown(view, 'Escape').handled).toBe(true)
    expect(slashMenu().dataset.show).toBe('false')
  })

  it('finds commands by description and aliases', async () => {
    const { view } = await mount()
    await openSlash(view, 'grid')
    await waitFor(() => expect(items().map((i) => i.textContent)).toEqual([expect.stringContaining('Table')]))
    setParagraph(view, '')
    typeAtCursor(view, '/表格')
    await waitFor(() => expect(items().map((i) => i.textContent)).toEqual([expect.stringContaining('Table')]))
  })

  it('inserts a 3 × 3 table from /table', async () => {
    const { view } = await mount()
    await openSlash(view, 'table')
    expect(keydown(view, 'Enter').handled).toBe(true)
    let table = null
    view.state.doc.descendants((node) => { if (node.type.name === 'table') table = node })
    expect(table).not.toBeNull()
    expect(table.childCount).toBe(3)
    expect(table.firstChild.childCount).toBe(3)
    expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(view.state.selection.$from.node(-1).type.name).toMatch(/table_(header|cell)/)
  })

  it('puts the cursor in the first cell when /table is used inside a list item', async () => {
    const { view } = await mount()
    const { schema } = view.state
    const item = schema.nodes.list_item.create(null, schema.nodes.paragraph.create(null, schema.text('/table')))
    const list = schema.nodes.bullet_list.create(null, item)
    const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, list)
    tr.setSelection(TextSelection.atEnd(tr.doc))
    view.dispatch(tr)
    await waitFor(() => expect(slashMenu().dataset.show).toBe('true'))
    expect(keydown(view, 'Enter').handled).toBe(true)
    expect(view.state.selection.$from.node(-1).type.name).toMatch(/table_(header|cell)/)
    view.dispatch(view.state.tr.insertText('Name'))
    expect(view.state.selection.$from.node(-1).textContent).toBe('Name')
  })

  it('hides when nothing matches a path or sentence, or the slash is not at the start', async () => {
    const { view } = await mount()
    await openSlash(view)
    typeAtCursor(view, 'etc/hosts')
    await waitFor(() => expect(slashMenu().dataset.show).toBe('false'))
    setParagraph(view, '/zz zz')
    await waitFor(() => expect(slashMenu().dataset.show).toBe('false'))
    setParagraph(view, 'a/')
    await new Promise((r) => setTimeout(r, 80))
    expect(slashMenu().dataset.show).toBe('false')
  })

  it('hides when the cursor is not at the end of the block', async () => {
    const { view } = await mount()
    await openSlash(view, 'h')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)))
    await waitFor(() => expect(slashMenu().dataset.show).toBe('false'))
  })

  it('hides for a node selection', async () => {
    const { view } = await mount()
    await openSlash(view, 'h')
    const { schema } = view.state
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.hr.create()))
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, findNodes(view.state.doc, 'hr')[0].pos)))
    await waitFor(() => expect(slashMenu().dataset.show).toBe('false'))
  })

  it('navigates with arrows and runs the active item on Enter', async () => {
    const { view } = await mount()
    await openSlash(view)
    expect(keydown(view, 'ArrowUp').handled).toBe(true)
    expect(items()[0].classList.contains('active')).toBe(true)
    keydown(view, 'ArrowDown')
    const { handled, event } = keydown(view, 'ArrowDown')
    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(items()[2].classList.contains('active')).toBe(true)
    // IME keys are left alone
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'ArrowDown', { isComposing: true })).toBe(false)
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'Enter', { keyCode: 229 })).toBe(false)
    // Unrelated keys fall through
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'x')).toBe(false)
    // Hovering moves the highlight
    items()[1].dispatchEvent(new MouseEvent('mouseenter'))
    expect(items()[1].classList.contains('active')).toBe(true)
    expect(keydown(view, 'Enter').handled).toBe(true)
    // Heading 2 applied, slash text cleared
    const first = view.state.doc.firstChild
    expect(first.type.name).toBe('heading')
    expect(first.attrs.level).toBe(2)
    expect(first.textContent).toBe('')
    expect(slashMenu().dataset.show).toBe('false')
    // Once hidden, keys pass through again
    expect(pluginKeydown(view, 'slash-menu_SLASH', 'ArrowDown')).toBe(false)
  })

  it('Escape closes the menu', async () => {
    const { view } = await mount()
    await openSlash(view)
    expect(keydown(view, 'Escape').handled).toBe(true)
    expect(slashMenu().dataset.show).toBe('false')
  })

  it('Enter with an empty filtered list just swallows the key', async () => {
    const { view } = await mount()
    await openSlash(view)
    // Make the list empty while the menu is still flagged visible
    typeAtCursor(view, 'zzzz')
    expect(keydown(view, 'Enter').handled).toBe(true)
  })

  it.each([
    ['Heading 1', (doc) => doc.firstChild.type.name === 'heading' && doc.firstChild.attrs.level === 1],
    ['Heading 3', (doc) => doc.firstChild.type.name === 'heading' && doc.firstChild.attrs.level === 3],
    ['Bullet List', (doc) => doc.firstChild.type.name === 'bullet_list'],
    ['Ordered List', (doc) => doc.firstChild.type.name === 'ordered_list'],
    ['Blockquote', (doc) => doc.firstChild.type.name === 'blockquote'],
    ['Code Block', (doc) => doc.firstChild.type.name === 'code_block'],
    ['Divider', (doc) => findNodes(doc, 'hr').length === 1],
    ['Math Formula', (doc) => findNodes(doc, 'math_block')[0]?.node.attrs.value === 'E = mc^2'],
  ])('slash command "%s"', async (label, check) => {
    const { view } = await mount()
    await openSlash(view)
    clickItem(label)
    expect(check(view.state.doc)).toBe(true)
    expect(view.state.doc.textContent.startsWith('/')).toBe(false)
  })

  it.each([
    ['Info Callout', 'info'],
    ['Warning Callout', 'warning'],
    ['Tip Callout', 'tip'],
    ['Danger Callout', 'danger'],
  ])('slash command "%s" opens a callout ready for typing', async (label, type) => {
    const { view, ref } = await mount()
    await openSlash(view)
    clickItem(label)
    expect(view.dom.querySelector(`.callout-block.callout-${type}`)).not.toBeNull()
    typeAtCursor(view, 'Never skip backups.')
    expect(ref.current.getMarkdown().trim()).toBe(`:::${type}\n\nNever skip backups.\n\n:::`)
  })

  it('slash command "Mermaid Diagram" inserts a mermaid code block', async () => {
    const { view, ref } = await mount()
    await openSlash(view)
    clickItem('Mermaid Diagram')
    const [block] = findNodes(view.state.doc, 'code_block')
    expect(block.node.attrs.language).toBe('mermaid')
    expect(ref.current.getMarkdown().trim()).toBe('```mermaid\ngraph TD\n    A[Start] --> B[End]\n```')
  })

  it('typing right after "Mermaid Diagram" replaces the starter diagram', async () => {
    const { view, ref } = await mount()
    await openSlash(view)
    clickItem('Mermaid Diagram')
    typeAtCursor(view, 'graph LR; X-->Y')
    expect(ref.current.getMarkdown().trim()).toBe('```mermaid\ngraph LR; X-->Y\n```')
  })

  it('a mermaid block inserted after text also starts with the starter selected', async () => {
    const { view, ref } = await mount()
    setParagraph(view, 'Intro')
    insertMermaid(view)
    typeAtCursor(view, 'graph LR; X-->Y')
    expect(ref.current.getMarkdown().trim()).toBe('Intro\n\n```mermaid\ngraph LR; X-->Y\n```')
  })

  it('the media item calls its open handler', async () => {
    const onMediaPickerOpen = vi.fn()
    const { view } = await mount({ onMediaPickerOpen })
    await openSlash(view)
    clickItem('Media Library')
    expect(onMediaPickerOpen).toHaveBeenCalledTimes(1)
  })

  it('the mindmap item calls its open handler with the slash text cleared', async () => {
    const onMindmapOpen = vi.fn()
    const { view } = await mount({ onMindmapOpen })
    await openSlash(view, 'mindmap')
    clickItem('Mindmap')
    expect(onMindmapOpen).toHaveBeenCalledTimes(1)
    expect(view.state.doc.textContent).toBe('')
  })

  it('the media item is a no-op without a handler', async () => {
    const { view } = await mount()
    await openSlash(view)
    expect(() => clickItem('Media Library')).not.toThrow()
    expect(view.state.doc.textContent).toBe('')
  })

  it('does not evaluate the menu during composition', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    Object.defineProperty(view, 'composing', { configurable: true, get: () => true })
    typeAtCursor(view, '/')
    await new Promise((r) => setTimeout(r, 80))
    expect(slashMenu().dataset.show).toBe('false')
    delete view.composing
  })
})

describe('Editor tables', () => {
  it('Tab in the last cell adds a row and keeps typing in the table', async () => {
    const { view, ref } = await mount({ defaultValue: '| A | B |\n| - | - |\n| 1 | 2 |' })
    const [lastCell] = findNodes(view.state.doc, 'table_cell').slice(-1)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lastCell.pos + 2)))

    const { handled, event } = keydown(view, 'Tab')
    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    typeAtCursor(view, '3')
    expect(findNodes(view.state.doc, 'table_row').map((r) => r.node.textContent)).toEqual(['12', '3'])
    expect(ref.current.getMarkdown()).toContain('| 3 ')
  })
})

describe('Editor wikilink autocomplete', () => {
  it('shows matching pages after [[ and inserts a wikilink node on Enter', async () => {
    const { view } = await mount()
    expect(api.get).toHaveBeenCalledWith('/pages')
    setParagraph(view, 'see ')
    typeAtCursor(view, '[[alp')
    const menu = wikiMenu()
    expect(menu.style.display).toBe('')
    const rows = menu.querySelectorAll('.wikilink-menu-item')
    expect([...rows].map((r) => r.querySelector('.wikilink-menu-slug').textContent)).toEqual(['/aaa11111', '/ccc33333'])
    expect(rows[0].classList.contains('active')).toBe(true)

    keydown(view, 'ArrowDown')
    keydown(view, 'ArrowDown') // clamped at the end
    expect(menu.querySelectorAll('.wikilink-menu-item')[1].classList.contains('active')).toBe(true)
    keydown(view, 'ArrowUp')
    keydown(view, 'ArrowUp') // clamped at the start
    expect(menu.querySelectorAll('.wikilink-menu-item')[0].classList.contains('active')).toBe(true)

    const { handled } = keydown(view, 'Enter')
    expect(handled).toBe(true)
    const [link] = findNodes(view.state.doc, 'wikilink')
    expect(link.node.attrs).toEqual({ slug: 'aaa11111', display: 'Alpha', transclusion: false })
    expect(view.state.doc.textContent).toBe('see ')
    expect(menu.style.display).toBe('none')
  })

  it('opens upward when the cursor is near the bottom of the screen, and stays inside the right edge', async () => {
    const { view } = await mount()
    const vh = window.innerHeight
    const vw = window.innerWidth
    const coords = vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: vw - 40, right: vw - 40, top: vh - 30, bottom: vh - 10 })
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 240, height: 200, top: 0, left: 0, right: 240, bottom: 200 })
    try {
      setParagraph(view, '')
      typeAtCursor(view, '[[')
      expect(wikiMenu().style.display).toBe('')
      expect(wikiMenu().style.top).toBe(`${vh - 30 - 4 - 200}px`)
      expect(wikiMenu().style.left).toBe(`${vw - 8 - 240}px`)
    } finally {
      coords.mockRestore()
      rect.mockRestore()
    }
  })

  it('matches by slug, supports Tab, and uses the part before |', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[bbb|whatever')
    expect(wikiMenu().querySelectorAll('.wikilink-menu-item')).toHaveLength(1)
    expect(keydown(view, 'Tab').handled).toBe(true)
    expect(findNodes(view.state.doc, 'wikilink')[0].node.attrs.slug).toBe('bbb22222')
  })

  it('mouse hover and click select a page', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[')
    const rows = () => wikiMenu().querySelectorAll('.wikilink-menu-item')
    expect(rows()).toHaveLength(3)
    rows()[2].dispatchEvent(new MouseEvent('mouseenter'))
    expect(rows()[2].classList.contains('active')).toBe(true)
    const md = new MouseEvent('mousedown', { cancelable: true })
    rows()[1].dispatchEvent(md)
    expect(md.defaultPrevented).toBe(true)
    expect(findNodes(view.state.doc, 'wikilink')[0].node.attrs.slug).toBe('bbb22222')
  })

  it('shows the empty label and Enter with no match is swallowed', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[nothing-here')
    expect(wikiMenu().querySelector('.wikilink-menu-empty').textContent).toBe('No pages found')
    expect(keydown(view, 'Enter').handled).toBe(true)
    expect(findNodes(view.state.doc, 'wikilink')).toHaveLength(0)
  })

  it('Escape hides the menu and other keys pass through', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[a')
    expect(pluginKeydown(view, 'wikilink-autocomplete', 'q')).toBe(false)
    expect(pluginKeydown(view, 'wikilink-autocomplete', 'Enter', { isComposing: true })).toBe(false)
    expect(keydown(view, 'Escape').handled).toBe(true)
    expect(wikiMenu().style.display).toBe('none')
  })

  it('repositions without re-rendering when nothing changed', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[a')
    const first = wikiMenu().firstChild
    // Selection-only update with identical query
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.selection.head)))
    expect(wikiMenu().firstChild).toBe(first)
  })

  it('hides once the link is closed, without a trigger, or on node selection', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[a')
    expect(wikiMenu().style.display).toBe('')
    setParagraph(view, '[[a]] b')
    expect(wikiMenu().style.display).toBe('none')
    setParagraph(view, '[[a')
    setParagraph(view, 'plain')
    expect(wikiMenu().style.display).toBe('none')

    setParagraph(view, '[[a')
    const { schema } = view.state
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.hr.create()))
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, findNodes(view.state.doc, 'hr')[0].pos)))
    expect(wikiMenu().style.display).toBe('none')
  })

  it('tolerates the page list failing to load or being a bare array', async () => {
    api.get.mockImplementation((url) => (url === '/pages' ? Promise.reject(new Error('x')) : Promise.resolve({ data: [] })))
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[')
    expect(wikiMenu().querySelector('.wikilink-menu-empty')).not.toBeNull()
    cleanup()

    api.get.mockImplementation((url) => (url === '/pages' ? Promise.resolve({ data: [PAGES[1]] }) : Promise.resolve({ data: [] })))
    const second = await mount()
    setParagraph(second.view, '')
    typeAtCursor(second.view, '[[')
    expect(wikiMenu().querySelectorAll('.wikilink-menu-item')).toHaveLength(1)
  })

  it('renders page titles and slugs as text, not HTML', async () => {
    const evil = { id: 99, slug: 'evl99999', title: '<img src=x onerror="alert(1)"><b>Bold</b>' }
    api.get.mockImplementation((url) => (url === '/pages' ? Promise.resolve({ data: [evil] }) : Promise.resolve({ data: [] })))
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '[[')
    const row = wikiMenu().querySelector('.wikilink-menu-item')
    expect(row.querySelector('img')).toBeNull()
    expect(row.querySelector('b')).toBeNull()
    expect(row.querySelector('.wikilink-menu-title').textContent).toBe(evil.title)
    expect(row.querySelector('.wikilink-menu-slug').textContent).toBe('/evl99999')
  })

  it('does not touch the menu during composition', async () => {
    const { view } = await mount()
    setParagraph(view, '')
    Object.defineProperty(view, 'composing', { configurable: true, get: () => true })
    typeAtCursor(view, '[[a')
    expect(wikiMenu().style.display).toBe('none')
    delete view.composing
  })
})

describe('Editor mention autocomplete', () => {
  const rows = () => [...mentionMenu().querySelectorAll('.wikilink-menu-item')]

  it('searches users without a page and inserts a mention + space', async () => {
    const { view } = await mount()
    setParagraph(view, 'hi ')
    typeAtCursor(view, '@al')
    expect(mentionMenu().style.display).toBe('')
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(api.get).toHaveBeenCalledWith('/users/search', { params: { q: 'al', limit: 10, active_only: true } })
    // Names and display names are HTML-escaped
    expect(rows()[1].querySelector('.wikilink-menu-title').textContent).toBe('@al<x>')
    expect(rows()[1].innerHTML).toContain('al&lt;x&gt;')
    expect(rows()[0].querySelector('.wikilink-menu-slug').textContent).toBe('Alice A')

    keydown(view, 'ArrowDown')
    keydown(view, 'ArrowDown')
    expect(rows()[1].classList.contains('active')).toBe(true)
    keydown(view, 'ArrowUp')
    keydown(view, 'ArrowUp')
    expect(rows()[0].classList.contains('active')).toBe(true)
    expect(keydown(view, 'Enter').handled).toBe(true)
    const [m] = findNodes(view.state.doc, 'mention')
    expect(m.node.attrs).toEqual({ name: 'alice', group: false })
    expect(view.state.doc.textContent).toBe('hi  ')
    expect(mentionMenu().style.display).toBe('none')
  })

  it('uses the ACL-aware endpoint with a page slug and lists groups for @@', async () => {
    const { view } = await mount({ pageSlug: 'pg123456' })
    setParagraph(view, '')
    typeAtCursor(view, '@@a')
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(api.get).toHaveBeenCalledWith('/users/mentionable', { params: { page_slug: 'pg123456', q: 'a' } })
    expect(rows()[0].querySelector('.wikilink-menu-title').textContent).toBe('@@admins')
    expect(rows()[0].querySelector('.wikilink-menu-slug').textContent).toBe('Admin & co')
    rows()[1].dispatchEvent(new MouseEvent('mouseenter'))
    expect(rows()[1].classList.contains('active')).toBe(true)
    rows()[1].dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    expect(findNodes(view.state.doc, 'mention')[0].node.attrs).toEqual({ name: 'all', group: true })
  })

  it('keeps the menu open through a dotted name', async () => {
    const { view } = await mount({ pageSlug: 'pg' })
    setParagraph(view, '')
    typeAtCursor(view, '@john.d')
    expect(mentionMenu().style.display).toBe('')
    expect(api.get).toHaveBeenCalledWith('/users/mentionable', { params: { page_slug: 'pg', q: 'john.d' } })
  })

  it('lists users for a single @ with a page slug', async () => {
    const { view } = await mount({ pageSlug: 'pg' })
    setParagraph(view, '')
    typeAtCursor(view, '@a')
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(keydown(view, 'Tab').handled).toBe(true)
    expect(findNodes(view.state.doc, 'mention')[0].node.attrs.name).toBe('amy')
  })

  it('handles missing users/groups in the mentionable response', async () => {
    mentionResponses['/users/mentionable'] = { data: {} }
    const { view } = await mount({ pageSlug: 'pg' })
    setParagraph(view, '')
    typeAtCursor(view, '@z')
    await waitFor(() => expect(mentionMenu().querySelector('.wikilink-menu-empty')).not.toBeNull())
    // Enter with nothing to pick falls through to the editor
    expect(keydown(view, 'Escape').handled).toBe(true)
  })

  it('shows the empty label and lets Enter through when nothing matches', async () => {
    mentionResponses['/users/search'] = { data: null }
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '@q')
    await waitFor(() => expect(mentionMenu().querySelector('.wikilink-menu-empty').textContent).toBe('No matches'))
    expect(pluginKeydown(view, 'mention-autocomplete', 'Enter')).toBe(false)
    expect(pluginKeydown(view, 'mention-autocomplete', 'Tab', { keyCode: 229 })).toBe(false)
    expect(pluginKeydown(view, 'mention-autocomplete', 'x')).toBe(false)
    expect(pluginKeydown(view, 'mention-autocomplete', 'Escape')).toBe(true)
    expect(mentionMenu().style.display).toBe('none')
    expect(pluginKeydown(view, 'mention-autocomplete', 'Escape')).toBe(false)
  })

  it.each([
    ['email-like text', 'mail me a@b'],
    ['name starting with a dash', '@-bob'],
    ['after a slash', 'path/@x'],
    ['triple at boundary', 'x@@@y'],
    ['no at sign', 'plain words'],
    ['whitespace after @', '@ '],
  ])('stays hidden for %s', async (_label, text) => {
    const { view } = await mount()
    setParagraph(view, text)
    expect(mentionMenu().style.display).toBe('none')
  })

  it('opens for a bare @ and does not refetch for the same state', async () => {
    const { view } = await mount()
    setParagraph(view, '@')
    expect(mentionMenu().style.display).toBe('')
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/users/search', { params: { q: '', limit: 10, active_only: true } }))
    const calls = api.get.mock.calls.length
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
    expect(api.get.mock.calls.length).toBe(calls)
  })

  it('drops out-of-order responses', async () => {
    let resolveFirst
    api.get.mockImplementation((url, { params } = {}) => {
      if (url === '/pages') return Promise.resolve({ data: [] })
      if (params.q === 'a') return new Promise((r) => { resolveFirst = r })
      return Promise.resolve({ data: [{ username: 'ab', display_name: '' }] })
    })
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '@a')
    typeAtCursor(view, 'b')
    await waitFor(() => expect(rows()).toHaveLength(1))
    await act(async () => resolveFirst({ data: [{ username: 'stale1' }, { username: 'stale2' }] }))
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('@ab')])
  })

  it('ignores fetch failures', async () => {
    api.get.mockImplementation((url) => (url === '/pages' ? Promise.resolve({ data: [] }) : Promise.reject(new Error('x'))))
    const { view } = await mount()
    setParagraph(view, '')
    typeAtCursor(view, '@a')
    await act(async () => {})
    expect(mentionMenu().style.display).toBe('')
    expect(rows()).toHaveLength(0)
  })

  it('hides on a node selection and during composition does nothing', async () => {
    const { view } = await mount()
    setParagraph(view, '@a')
    expect(mentionMenu().style.display).toBe('')
    const { schema } = view.state
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.hr.create()))
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, findNodes(view.state.doc, 'hr')[0].pos)))
    expect(mentionMenu().style.display).toBe('none')

    Object.defineProperty(view, 'composing', { configurable: true, get: () => true })
    setParagraph(view, '@b')
    expect(mentionMenu().style.display).toBe('none')
    delete view.composing
  })
})

describe('Editor format toolbar', () => {
  const toolbar = () => document.body.querySelector('.format-toolbar')
  function selectWord(view, word) {
    const text = view.state.doc.textContent
    const i = text.indexOf(word)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1 + i, 1 + i + word.length)))
  }

  it('appears over a text selection and applies a mark from its buttons', async () => {
    const { view } = await mount()
    setParagraph(view, 'make this bold')
    expect(toolbar().style.display).toBe('none')
    selectWord(view, 'bold')
    expect(toolbar().style.display).toBe('')
    const bold = toolbar().querySelector('[data-action="bold"]')
    expect(bold.getAttribute('aria-label')).toMatch(/Bold/)
    bold.click()
    expect(view.state.doc.rangeHasMark(11, 15, view.state.schema.marks.strong)).toBe(true)
    expect(bold.classList.contains('is-active')).toBe(true)
    // Collapsing the selection hides it again
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
    expect(toolbar().style.display).toBe('none')
  })

  it('stays away from code blocks', async () => {
    const { view } = await mount()
    const { schema } = view.state
    const code = schema.nodes.code_block.create(null, schema.text('let x = 1'))
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, code))
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4)))
    expect(toolbar().style.display).toBe('none')
  })

  it('opens the link field on Ctrl+K and links the selection', async () => {
    const { view } = await mount()
    setParagraph(view, 'read the docs')
    selectWord(view, 'docs')
    expect(keydown(view, 'k', { ctrlKey: true }).handled).toBe(true)
    expect(toolbar().classList.contains('is-link')).toBe(true)
    const input = toolbar().querySelector('input')
    expect(input).toHaveFocus()
    input.value = 'https://docs.example'
    toolbar().querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    let href = null
    view.state.doc.descendants((node) => {
      const mark = node.marks?.find((m) => m.type.name === 'link')
      if (mark && node.text === 'docs') href = mark.attrs.href
    })
    expect(href).toBe('https://docs.example')
    expect(toolbar().classList.contains('is-link')).toBe(false)
  })

  it('Escape closes the link field without changing anything', async () => {
    const { view } = await mount()
    setParagraph(view, 'plain words')
    selectWord(view, 'words')
    keydown(view, 'k', { ctrlKey: true })
    const input = toolbar().querySelector('input')
    input.value = 'https://x.example'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(toolbar().classList.contains('is-link')).toBe(false)
    expect(view.state.doc.rangeHasMark(1, view.state.doc.content.size, view.state.schema.marks.link)).toBe(false)
  })
})

describe('Editor typing room', () => {
  it('scrolls early and keeps room around the cursor near the screen edges', async () => {
    const { view } = await mount()
    expect(view.someProp('scrollMargin')).toEqual(expect.objectContaining({ bottom: 200 }))
    expect(view.someProp('scrollThreshold')).toEqual(expect.objectContaining({ bottom: 120 }))
  })
})

describe('Editor keyboard plugins', () => {
  it('Tab moves focus out via onTabOut in plain paragraphs', async () => {
    const onTabOut = vi.fn()
    const { view } = await mount({ onTabOut })
    setParagraph(view, 'x')
    const { handled, event } = keydown(view, 'Tab')
    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(onTabOut).toHaveBeenCalledTimes(1)
    expect(keydown(view, 'Tab', { shiftKey: true }).handled).toBe(false)
    expect(keydown(view, 'Tab', { isComposing: true }).handled).toBe(false)
    expect(onTabOut).toHaveBeenCalledTimes(1)
  })

  it('Tab stays in the editor inside lists and code blocks', async () => {
    const onTabOut = vi.fn()
    const { view } = await mount({ onTabOut, defaultValue: '- item\n\n```\ncode\n```' })
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)))
    keydown(view, 'Tab')
    const codePos = findNodes(view.state.doc, 'code_block')[0].pos
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, codePos + 2)))
    keydown(view, 'Tab')
    expect(onTabOut).not.toHaveBeenCalled()
  })

  it('Tab is not intercepted without an onTabOut handler', async () => {
    const { view } = await mount()
    setParagraph(view, 'x')
    expect(keydown(view, 'Tab').handled).toBe(false)
  })

  it('swallows the stray Enter right after compositionend only', async () => {
    const { view } = await mount()
    setParagraph(view, 'abc')
    // A normal Enter long after load is not swallowed by the guard.
    const before = view.state.doc.childCount
    keydown(view, 'Enter')
    expect(view.state.doc.childCount).toBe(before + 1)

    view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const stray = keydown(view, 'Enter')
    expect(stray.handled).toBe(true)
    expect(stray.event.defaultPrevented).toBe(true)
    expect(view.state.doc.childCount).toBe(before + 1)
  })
})

describe('Editor image upload', () => {
  function transferEvent(type, field, files) {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, field, { value: { files, items: [], types: ['Files'], getData: () => '' } })
    return ev
  }

  it('uploads a pasted image and inserts it, named after the file', async () => {
    api.post.mockResolvedValue({ data: { url: '/media/p.png' } })
    const { view } = await mount()
    setParagraph(view, 'x')
    const file = new File(['x'], 'release plan.png', { type: 'image/png' })
    const ev = transferEvent('paste', 'clipboardData', [file])
    view.dom.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(view.dom.querySelector('.image-upload-placeholder').textContent).toBe('Uploading release plan.png…')
    await waitFor(() => expect(findNodes(view.state.doc, 'image')).toHaveLength(1))
    expect(findNodes(view.state.doc, 'image')[0].node.attrs).toMatchObject({ src: '/media/p.png', alt: 'release plan' })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post.mock.calls[0][0]).toBe('/media/upload')
    expect(api.post.mock.calls[0][1].get('file')).toBe(file)
  })

  it('uploads a dropped image', async () => {
    api.post.mockResolvedValue({ data: { url: '/media/d.png' } })
    const { view } = await mount()
    // jsdom has no layout to resolve the drop point from
    view.posAtCoords = () => ({ pos: 1, inside: -1 })
    view.dom.dispatchEvent(transferEvent('drop', 'dataTransfer', [new File(['x'], 'd.png', { type: 'image/png' })]))
    await waitFor(() => expect(findNodes(view.state.doc, 'image')).toHaveLength(1))
  })

  it('shows why an upload failed', async () => {
    api.post.mockRejectedValue({ response: { data: { detail: 'File too large' } } })
    const { view } = await mount()
    view.dom.dispatchEvent(transferEvent('paste', 'clipboardData', [new File(['g'], 'g.gif', { type: 'image/gif' })]))
    await waitFor(() => expect(view.dom.querySelector('[role="alert"]').textContent).toContain('Could not upload g.gif: File too large'))
    expect(findNodes(view.state.doc, 'image')).toHaveLength(0)
  })

  it('leaves text pastes alone', async () => {
    const { view } = await mount()
    view.dom.dispatchEvent(transferEvent('paste', 'clipboardData', []))
    // ProseMirror retries an unhandled paste on a timer; let it run before the editor is torn down
    await act(async () => { await new Promise((r) => setTimeout(r, 80)) })
    expect(api.post).not.toHaveBeenCalled()
  })

  it('skips insertion if the editor was torn down mid-upload', async () => {
    let resolve
    api.post.mockReturnValue(new Promise((r) => { resolve = r }))
    const { view, unmount } = await mount()
    view.dom.dispatchEvent(transferEvent('paste', 'clipboardData', [new File(['x'], 'a.png', { type: 'image/png' })]))
    unmount()
    await act(async () => resolve({ data: { url: '/m.png' } }))
    expect(api.post).toHaveBeenCalled()
  })
})

describe('Editor lifecycle', () => {
  it('cleans up menus and the editor on unmount', async () => {
    const { unmount, editor } = await mount()
    expect(wikiMenu()).not.toBeNull()
    expect(mentionMenu()).not.toBeNull()
    expect(document.body.querySelector('.table-tooltip')).not.toBeNull()
    unmount()
    // Milkdown tears the view down asynchronously
    await waitFor(() => expect(editor.status).toBe('Destroyed'))
    expect(wikiMenu()).toBeNull()
    expect(mentionMenu()).toBeNull()
    expect(document.body.querySelector('.table-tooltip')).toBeNull()
  })

  it('destroys an editor that finishes initializing after unmount', async () => {
    const { unmount } = render(<Editor defaultValue="x" />)
    const editor = made.at(-1)
    unmount()
    await waitFor(() => expect(editor.status).toBe('Destroyed'))
  })
})
