// Floating format toolbar: appears over a text selection with bold, italic,
// strikethrough, inline code and link. Ctrl/Cmd+K inside the editor opens the
// link field (with or without a selection) instead of the site search.
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { keymap } from '@milkdown/kit/prose/keymap'
import { toggleMark } from '@milkdown/kit/prose/commands'
import { $prose } from '@milkdown/kit/utils'

const MARKS = [
  { id: 'bold', mark: 'strong', glyph: 'B' },
  { id: 'italic', mark: 'emphasis', glyph: 'I' },
  { id: 'strike', mark: 'strike_through', glyph: 'S' },
  { id: 'code', mark: 'inlineCode', glyph: '</>' },
]
const LINK_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'

/** True when the mark is anywhere in the selection (or stored at the cursor) — what toggling would remove. */
export function markActive(state, markType) {
  if (!markType) return false
  const { from, to, empty, $from } = state.selection
  if (empty) return !!markType.isInSet(state.storedMarks || $from.marks())
  return state.doc.rangeHasMark(from, to, markType)
}

/** The full extent of the link under the cursor or selection start, if any. */
export function linkRange(state) {
  const type = state.schema.marks.link
  if (!type) return null
  const { $from } = state.selection
  const start = $from.start()
  const at = $from.parentOffset
  const kids = []
  $from.parent.forEach((child, offset) => kids.push({ a: offset, b: offset + child.nodeSize, mark: type.isInSet(child.marks) }))
  let i = kids.findIndex((k) => k.mark && k.a <= at && at < k.b)
  if (i === -1) i = kids.findIndex((k) => k.mark && k.b === at) // cursor right after a link
  if (i === -1) return null
  const href = kids[i].mark.attrs.href
  let lo = i
  let hi = i
  while (lo > 0 && kids[lo - 1].mark?.attrs.href === href) lo--
  while (hi < kids.length - 1 && kids[hi + 1].mark?.attrs.href === href) hi++
  return { from: start + kids[lo].a, to: start + kids[hi].b, href }
}

/** Put a link on [from, to); with an empty range, insert the URL itself as the link text. */
export function applyLink(state, dispatch, href, range = state.selection) {
  const type = state.schema.marks.link
  const url = href.trim()
  if (!type || !url) return false
  const mark = type.create({ href: url })
  let tr = state.tr
  let { from, to } = range
  if (from === to) {
    tr = tr.insertText(url, from, to)
    to = from + url.length
  }
  tr = tr.removeMark(from, to, type).addMark(from, to, mark)
  tr = tr.setSelection(TextSelection.create(tr.doc, to)).removeStoredMark(type)
  dispatch(tr.scrollIntoView())
  return true
}

export function removeLink(state, dispatch) {
  const type = state.schema.marks.link
  const range = linkRange(state)
  if (!type || !range) return false
  dispatch(state.tr.removeMark(range.from, range.to, type))
  return true
}

function canFormat(view) {
  const { selection } = view.state
  if (!(selection instanceof TextSelection)) return false
  const { $from, $to } = selection
  if (!$from.parent.inlineContent || !$to.parent.inlineContent) return false
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) return false
  return true
}

class FormatToolbar {
  constructor(view, labels) {
    this.view = view
    this.labels = labels
    this.mouseDown = false
    this.linkMode = null // { from, to } while the link field is open

    this.el = document.createElement('div')
    this.el.className = 'format-toolbar'
    this.el.setAttribute('role', 'toolbar')
    this.el.setAttribute('aria-label', labels.toolbar)
    this.el.style.display = 'none'
    // Keep the editor selection when a button is pressed.
    this.el.addEventListener('mousedown', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault() })

    this.buttons = {}
    for (const m of MARKS) {
      const b = this.button(m.id, labels[m.id], () => this.toggle(m.mark))
      b.textContent = m.glyph
      b.classList.add(`is-${m.id}`)
      this.el.appendChild(b)
    }
    const sep = document.createElement('span')
    sep.className = 'format-toolbar-sep'
    this.el.appendChild(sep)
    const link = this.button('link', labels.link, () => this.openLink())
    link.innerHTML = LINK_ICON
    this.el.appendChild(link)

    // Link field (replaces the buttons while open)
    this.linkForm = document.createElement('form')
    this.linkForm.className = 'format-toolbar-link'
    this.input = document.createElement('input')
    this.input.type = 'url'
    this.input.inputMode = 'url'
    this.input.placeholder = labels.linkPlaceholder
    this.input.setAttribute('aria-label', labels.link)
    this.apply = document.createElement('button')
    this.apply.type = 'submit'
    this.apply.className = 'format-toolbar-apply'
    this.apply.textContent = labels.apply
    this.unlink = document.createElement('button')
    this.unlink.type = 'button'
    this.unlink.className = 'format-toolbar-unlink'
    this.unlink.textContent = labels.removeLink
    this.unlink.addEventListener('click', () => {
      removeLink(this.view.state, this.view.dispatch)
      this.closeLink(true)
    })
    this.linkForm.append(this.input, this.apply, this.unlink)
    this.linkForm.addEventListener('submit', (e) => {
      e.preventDefault()
      if (!this.linkMode) return
      const { state, dispatch } = this.view
      if (applyLink(state, dispatch, this.input.value, this.linkMode)) this.closeLink(true)
    })
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this.closeLink(true)
      }
    })
    this.linkForm.addEventListener('focusout', (e) => {
      if (this.linkMode && !this.el.contains(e.relatedTarget) && e.relatedTarget !== this.view.dom) this.closeLink(false)
    })
    this.el.appendChild(this.linkForm)
    document.body.appendChild(this.el)

    this.onDown = () => { this.mouseDown = true }
    this.onUp = () => {
      if (!this.mouseDown) return
      this.mouseDown = false
      this.update(this.view)
    }
    this.onBlur = (e) => {
      if (this.el.contains(e.relatedTarget)) return
      if (!this.linkMode) this.hide()
    }
    this.onScroll = () => { if (this.el.style.display !== 'none') this.position() }
    view.dom.addEventListener('mousedown', this.onDown)
    document.addEventListener('mouseup', this.onUp)
    view.dom.addEventListener('blur', this.onBlur)
    window.addEventListener('scroll', this.onScroll, true)
    window.addEventListener('resize', this.onScroll)
  }

  button(id, label, run) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'format-toolbar-btn'
    b.dataset.action = id
    b.title = label
    b.setAttribute('aria-label', label)
    b.addEventListener('click', run)
    this.buttons[id] = b
    return b
  }

  toggle(markName) {
    const type = this.view.state.schema.marks[markName]
    if (!type) return
    toggleMark(type)(this.view.state, this.view.dispatch)
    this.view.focus()
  }

  /** Open the link field for the selection, or for the link under the cursor. */
  openLink() {
    const { state } = this.view
    const existing = linkRange(state)
    const { from, to } = state.selection
    const range = from === to && existing ? existing : { from, to }
    this.linkMode = { from: range.from, to: range.to }
    this.el.classList.add('is-link')
    this.input.value = existing?.href || ''
    this.unlink.hidden = !existing
    this.show()
    this.input.focus()
    this.input.select()
    return true
  }

  closeLink(refocus) {
    this.linkMode = null
    this.el.classList.remove('is-link')
    if (refocus) this.view.focus()
    this.update(this.view)
  }

  update(view) {
    this.view = view
    if (this.linkMode) {
      this.position()
      return
    }
    if (this.mouseDown || view.composing || !view.hasFocus() || view.state.selection.empty || !canFormat(view)) {
      this.hide()
      return
    }
    for (const m of MARKS) {
      const active = markActive(view.state, view.state.schema.marks[m.mark])
      this.buttons[m.id].classList.toggle('is-active', active)
      this.buttons[m.id].setAttribute('aria-pressed', String(active))
      this.buttons[m.id].hidden = !view.state.schema.marks[m.mark]
    }
    this.buttons.link.classList.toggle('is-active', !!linkRange(view.state))
    this.show()
  }

  show() {
    this.el.style.display = ''
    this.position()
  }

  hide() {
    this.el.style.display = 'none'
  }

  position() {
    const { view } = this
    const range = this.linkMode || view.state.selection
    const doc = view.state.doc
    const from = Math.min(range.from, doc.content.size)
    const to = Math.min(range.to, doc.content.size)
    let start
    let end
    try {
      start = view.coordsAtPos(from)
      end = view.coordsAtPos(to)
    } catch {
      return
    }
    const box = this.el.getBoundingClientRect()
    const gap = 8
    const top = Math.min(start.top, end.top)
    const bottom = Math.max(start.bottom, end.bottom)
    const center = from === to ? start.left : (Math.min(start.left, end.left) + Math.max(start.right, end.right)) / 2
    // Touch screens put their own copy/paste bubble above the selection.
    const coarse = window.matchMedia?.('(pointer: coarse)').matches
    const inTable = view.state.selection.$from.node(-1)?.type.name?.startsWith('table')
    let y = top - box.height - gap
    if (coarse || inTable || y < 64) y = bottom + gap
    const x = Math.min(Math.max(gap, center - box.width / 2), window.innerWidth - box.width - gap)
    this.el.style.left = `${Math.round(x)}px`
    this.el.style.top = `${Math.round(y)}px`
  }

  destroy() {
    this.view.dom.removeEventListener('mousedown', this.onDown)
    document.removeEventListener('mouseup', this.onUp)
    this.view.dom.removeEventListener('blur', this.onBlur)
    window.removeEventListener('scroll', this.onScroll, true)
    window.removeEventListener('resize', this.onScroll)
    this.el.remove()
  }
}

const key = new PluginKey('jw-format-toolbar')

export function formatToolbar(labels) {
  return $prose(() => {
    let toolbar = null
    const keys = keymap({ 'Mod-k': () => (toolbar ? toolbar.openLink() : false) })
    return new Plugin({
      key,
      props: {
        handleKeyDown: (view, event) => keys.props.handleKeyDown(view, event),
      },
      view(editorView) {
        toolbar = new FormatToolbar(editorView, labels)
        return {
          update: (view) => toolbar.update(view),
          destroy: () => {
            toolbar.destroy()
            toolbar = null
          },
        }
      },
    })
  })
}
