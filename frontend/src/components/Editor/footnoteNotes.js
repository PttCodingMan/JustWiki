// Footnotes in the editor, set as the page sets them (lib/markdown.js):
// marks show numbers in the order notes are first referenced, the numbered
// list of notes is drawn after the last block, and in the notebook themes a
// note made only of text is copied into the margin beside its first mark in
// running text. Both are copies: the definitions stay where they are written,
// folded away until one is opened for editing (clicking a copy opens it).
// The Markdown keeps `[^label]` syntax.
import { Plugin, PluginKey, Selection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { DOMSerializer } from '@milkdown/kit/prose/model'
import { $prose } from '@milkdown/kit/utils'
import { locateCallouts } from './callout'
import { layoutSidenotes } from '../../lib/sidenotes'
import { syncWideBlocks } from './wideBlocks'

const key = new PluginKey('footnoteNotes')

// 和 lib/markdown.js 的 SIDENOTE_HOSTS 一致：只有內文裡的註號會把註放到頁邊
const SIDENOTE_HOSTS = new Set(['paragraph', 'bullet_list', 'ordered_list', 'list_item', 'blockquote'])
const labelKey = (label) => label.toLowerCase()

function analyse(doc) {
  const definitions = new Map()
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_definition') {
      const k = labelKey(node.attrs.label)
      if (!definitions.has(k)) definitions.set(k, { node, pos })
      return false
    }
    return true
  })

  const calloutBlocks = new Set()
  for (const c of locateCallouts(doc)) for (const b of c.blocks) calloutBlocks.add(b.pos)

  const numbers = new Map()
  const refs = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_definition') return false
    if (node.type.name !== 'footnote_reference') return true
    const k = labelKey(node.attrs.label)
    if (definitions.has(k) && !numbers.has(k)) numbers.set(k, numbers.size + 1)
    refs.push({ node, pos, k })
    return false
  })

  const inRunningText = (pos) => {
    const $pos = doc.resolve(pos)
    for (let d = 1; d <= $pos.depth; d++) {
      if (!SIDENOTE_HOSTS.has($pos.node(d).type.name)) return false
    }
    return !calloutBlocks.has($pos.before(1))
  }
  const textOnly = (def) => def.node.childCount > 0 && def.node.content.content.every((c) => c.type.name === 'paragraph')

  // 每則註只放一次，放在第一個位於內文的註號旁
  const sidenotes = new Map()
  for (const r of refs) {
    const def = definitions.get(r.k)
    if (!def || sidenotes.has(r.k) || !textOnly(def) || !inRunningText(r.pos)) continue
    sidenotes.set(r.k, r.pos)
  }
  return { definitions, numbers, refs, sidenotes }
}

function sidenoteDOM(view, def, number, label) {
  const el = document.createElement('span')
  el.className = 'sidenote'
  el.setAttribute('role', 'note')
  el.contentEditable = 'false'
  el.dataset.label = label
  const num = document.createElement('span')
  num.className = 'sidenote-num'
  num.textContent = String(number)
  el.append(num)
  const serializer = DOMSerializer.fromSchema(view.state.schema)
  def.node.forEach((paragraph, _offset, i) => {
    if (i > 0) el.append(document.createElement('br'))
    el.append(serializer.serializeFragment(paragraph.content))
  })
  return el
}

// 閱讀頁頁尾 <section class="footnotes"> 的副本：依編號排列，CSS 沿用閱讀頁的規則
function endListDOM(view, entries, sidenotes) {
  const serializer = DOMSerializer.fromSchema(view.state.schema)
  const section = document.createElement('section')
  section.className = 'footnotes'
  section.setAttribute('role', 'doc-endnotes')
  section.contentEditable = 'false'
  const list = document.createElement('ol')
  list.className = 'footnotes-list'
  for (const { k, def } of entries) {
    const item = document.createElement('li')
    item.className = sidenotes.has(k) ? 'footnote-item has-sidenote' : 'footnote-item'
    item.dataset.label = def.node.attrs.label
    item.append(serializer.serializeFragment(def.node.content))
    const back = document.createElement('a')
    back.className = 'footnote-backref'
    back.textContent = '↩︎'
    const host = item.lastElementChild?.tagName === 'P' ? item.lastElementChild : item
    host.append(' ', back)
    list.append(item)
  }
  section.append(list)
  return section
}

function buildDecorations(state) {
  const { definitions, numbers, refs, sidenotes } = analyse(state.doc)
  const { from, to } = state.selection
  const decorations = []
  for (const r of refs) {
    decorations.push(Decoration.node(r.pos, r.pos + r.node.nodeSize, {}, { footnoteNum: numbers.get(r.k) ?? null }))
    if (sidenotes.get(r.k) === r.pos) {
      const def = definitions.get(r.k)
      const n = numbers.get(r.k)
      decorations.push(Decoration.widget(r.pos + r.node.nodeSize, (view) => sidenoteDOM(view, def, n, r.node.attrs.label), {
        side: 1,
        ignoreSelection: true,
        key: `sidenote-${r.k}-${n}-${JSON.stringify(def.node.toJSON())}`,
      }))
    }
  }
  for (const [k, def] of definitions) {
    const editing = from >= def.pos && to <= def.pos + def.node.nodeSize
    decorations.push(Decoration.node(def.pos, def.pos + def.node.nodeSize, { class: editing ? 'is-editing' : '' }, { footnoteNum: numbers.get(k) ?? null }))
  }
  const listed = [...numbers.keys()].map((k) => ({ k, def: definitions.get(k) }))
  if (listed.length) {
    const listKey = `footnotes-${JSON.stringify(listed.map(({ k, def }) => [k, sidenotes.has(k), def.node.toJSON()]))}`
    decorations.push(Decoration.widget(state.doc.content.size, (view) => endListDOM(view, listed, sidenotes), {
      side: 1,
      ignoreSelection: true,
      key: listKey,
    }))
  }
  return DecorationSet.create(state.doc, decorations)
}

const numberIn = (decorations) => decorations.find((d) => d.spec?.footnoteNum !== undefined)?.spec.footnoteNum ?? null

class ReferenceView {
  constructor(node, decorations) {
    this.dom = document.createElement('sup')
    this.dom.dataset.type = 'footnote_reference'
    this.dom.contentEditable = 'false'
    this.update(node, decorations)
  }

  update(node, decorations) {
    if (node.type.name !== 'footnote_reference') return false
    this.dom.dataset.label = node.attrs.label
    const n = numberIn(decorations)
    // 沒有對應定義的註號，閱讀頁照原文顯示
    this.dom.textContent = n == null ? `[^${node.attrs.label}]` : String(n)
    this.dom.classList.toggle('is-unresolved', n == null)
    return true
  }

  selectNode() { this.dom.classList.add('ProseMirror-selectednode') }
  deselectNode() { this.dom.classList.remove('ProseMirror-selectednode') }
  ignoreMutation() { return true }
}

class DefinitionView {
  constructor(node, decorations) {
    this.dom = document.createElement('dl')
    this.dom.dataset.type = 'footnote_definition'
    this.number = document.createElement('dt')
    this.number.contentEditable = 'false'
    this.contentDOM = document.createElement('dd')
    this.dom.append(this.number, this.contentDOM)
    this.update(node, decorations)
  }

  update(node, decorations) {
    if (node.type.name !== 'footnote_definition') return false
    this.dom.dataset.label = node.attrs.label
    const n = numberIn(decorations)
    this.number.textContent = n == null ? node.attrs.label : String(n)
    return true
  }

  ignoreMutation(mutation) {
    return !this.contentDOM.contains(mutation.target)
  }
}

function editDefinition(view, label) {
  const { definitions } = analyse(view.state.doc)
  const def = definitions.get(labelKey(label))
  if (!def) return false
  const sel = Selection.near(view.state.doc.resolve(def.pos + 1))
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView())
  view.focus()
  return true
}

export const footnoteNotes = $prose(() => new Plugin({
  key,
  // 頁邊的註彼此重疊或撞到過寬的程式碼、表格時往下推，和閱讀頁同一套排法
  view(view) {
    let frame = 0
    const relayout = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const wide = syncWideBlocks(view)
        if (wide) layoutSidenotes(view.dom, { wide })
      })
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(relayout)
    observer?.observe(view.dom)
    relayout()
    return {
      update: relayout,
      destroy: () => { cancelAnimationFrame(frame); observer?.disconnect() },
    }
  },
  state: {
    init: (_, state) => buildDecorations(state),
    apply: (tr, previous, _old, state) => (tr.docChanged || tr.selectionSet ? buildDecorations(state) : previous),
  },
  props: {
    decorations: (state) => key.getState(state),
    nodeViews: {
      footnote_reference: (node, _view, _getPos, decorations) => new ReferenceView(node, decorations),
      footnote_definition: (node, _view, _getPos, decorations) => new DefinitionView(node, decorations),
    },
    handleDOMEvents: {
      // 頁邊的註和頁尾清單都只是副本；點它就到定義那一段去改
      mousedown: (view, event) => {
        const note = event.target.closest?.('.sidenote, .footnote-item')
        if (!note || !view.dom.contains(note)) return false
        event.preventDefault()
        return editDefinition(view, note.dataset.label)
      },
    },
  },
}))
