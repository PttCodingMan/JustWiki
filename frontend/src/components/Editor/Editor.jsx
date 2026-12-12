import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Editor as MilkdownEditor, rootCtx, defaultValueCtx, commandsCtx, serializerCtx, editorViewCtx, editorViewOptionsCtx } from '@milkdown/kit/core'
import { commonmark, headingSchema, blockquoteSchema, hrSchema, bulletListSchema, orderedListSchema, codeBlockSchema } from '@milkdown/kit/preset/commonmark'
import { clearTextInCurrentBlockCommand, setBlockTypeCommand, wrapInBlockTypeCommand, addBlockTypeCommand } from '@milkdown/kit/preset/commonmark'
import { gfm, insertTableCommand } from '@milkdown/kit/preset/gfm'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { history } from '@milkdown/kit/plugin/history'
import { slashFactory, SlashProvider } from '@milkdown/kit/plugin/slash'
import { TextSelection, Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'
import api from '../../api/client'
import { wikilink } from './wikilink'
import { linkInputRule } from './linkInputRule'
import { mention } from './mention'
import { math, mathBlockSchema } from './math'
import { calloutDecorations } from './callout'
import { stickyNotes } from './stickyNotes'
import { tableTooltip } from './tableTooltip'
import { tableKeys } from './tableKeys'
import { imageLayout } from './imageLayout'
import { imageTooltip } from './imageTooltip'
import { imageUpload } from './imageUpload'
import { tablePasteExpand } from './tablePasteExpand'
import { isStrayPostCompositionEnter, NO_COMPOSITION } from './imeGuard'
import { createChangeEmitter } from './changeEmitter'
import { matchSlashItems, looksLikeCommandQuery } from './slashMatch'
import { typingRoom } from './typingRoom'
import { formatToolbar } from './formatToolbar'
import { codeBlockWithMeta } from './codeBlockMeta'
import { codeLanguage } from './codeLanguage'
import { insertMindmapBlock, replaceMindmapBlockAt } from './mindmapBlock'
import { insertCallout, insertMermaid } from './slashBlocks'
import { createMindmapNodeViews, mindmapKeys, selectMindmapAt } from './mindmapNodeView'
import { trailingParagraph } from './trailingParagraph'
import { blockHints } from './blockHints'
import { taskCheckboxes } from './taskList'
import { codeColors } from './codeColors'
import { footnoteNotes } from './footnoteNotes'
import { wideBlocks } from './wideBlocks'
import { mermaidPreview } from './mermaidPreview'
import { transclusionView } from './transclusionView'
import { formatShortcut } from '../../lib/shortcut'
import MindmapView from '../MindmapView'

const SLASH_ITEM_DEFS = [
  { id: 'h1', icon: 'H1' },
  { id: 'h2', icon: 'H2' },
  { id: 'h3', icon: 'H3' },
  { id: 'bullet', icon: '\u2022' },
  { id: 'ordered', icon: '1.' },
  { id: 'quote', icon: '\u275D' },
  { id: 'code', icon: '</>' },
  { id: 'hr', icon: '\u2014' },
  { id: 'table', icon: '\u25A6', keywords: 'table grid 表格 表 テーブル 표' },
  { id: 'callout-info', icon: '\u2139' },
  { id: 'callout-warning', icon: '\u26A0' },
  { id: 'callout-tip', icon: '\u2713' },
  { id: 'callout-danger', icon: '\u2715' },
  { id: 'callout-sticky', icon: '\u270E', keywords: 'sticky note post-it memo 便利貼 便條 付箋 メモ 포스트잇 메모' },
  { id: 'mermaid', icon: '\u25C7' },
  { id: 'mindmap', icon: '\u2442' },
  { id: 'math', icon: '\u03A3' },
  { id: 'media', icon: '\u{1F5BC}' },
]

async function uploadImage(file) {
  const formData = new FormData()
  formData.append('file', file)
  const res = await api.post('/media/upload', formData)
  return res.data.url
}

function buildSlashItems(t) {
  return SLASH_ITEM_DEFS.map((d) => ({
    id: d.id,
    icon: d.icon,
    label: t(`slash.items.${d.id}.label`),
    desc: t(`slash.items.${d.id}.desc`),
    keywords: d.keywords || '',
  }))
}

function executeSlashCommand(ctx, id, view, mediaHandlerRef, mindmapHandlerRef) {
  const commands = ctx.get(commandsCtx)
  commands.call(clearTextInCurrentBlockCommand.key)

  if (id.startsWith('callout-')) {
    if (view) insertCallout(view, id.replace('callout-', ''))
    return
  }

  if (id === 'mermaid') {
    if (view) insertMermaid(view)
    return
  }

  if (id === 'math' && view) {
    const { state, dispatch } = view
    const mathType = mathBlockSchema.type(ctx)
    const node = mathType.create({ value: 'E = mc^2' })
    dispatch(state.tr.replaceSelectionWith(node))
    return
  }

  if (id === 'media') {
    if (mediaHandlerRef?.current) mediaHandlerRef.current()
    return
  }

  if (id === 'mindmap') {
    if (mindmapHandlerRef?.current) mindmapHandlerRef.current()
    return
  }

  switch (id) {
    case 'h1':
      commands.call(setBlockTypeCommand.key, { nodeType: headingSchema.type(ctx), attrs: { level: 1 } })
      break
    case 'h2':
      commands.call(setBlockTypeCommand.key, { nodeType: headingSchema.type(ctx), attrs: { level: 2 } })
      break
    case 'h3':
      commands.call(setBlockTypeCommand.key, { nodeType: headingSchema.type(ctx), attrs: { level: 3 } })
      break
    case 'bullet':
      commands.call(wrapInBlockTypeCommand.key, { nodeType: bulletListSchema.type(ctx) })
      break
    case 'ordered':
      commands.call(wrapInBlockTypeCommand.key, { nodeType: orderedListSchema.type(ctx) })
      break
    case 'quote':
      commands.call(wrapInBlockTypeCommand.key, { nodeType: blockquoteSchema.type(ctx) })
      break
    case 'code':
      commands.call(setBlockTypeCommand.key, { nodeType: codeBlockSchema.type(ctx) })
      break
    case 'hr':
      commands.call(addBlockTypeCommand.key, { nodeType: hrSchema.type(ctx) })
      break
    case 'table': {
      // Milkdown 的插入表格在清單裡會把游標留在表格前面；插好後把游標放進第一格，直接就能打字。
      const before = view ? view.state.selection.from : null
      commands.call(insertTableCommand.key, { row: 3, col: 3 })
      if (view && before != null) {
        const { doc } = view.state
        let cellPos = null
        doc.nodesBetween(Math.min(before, doc.content.size), doc.content.size, (node, pos) => {
          if (cellPos != null) return false
          if (node.type.name === 'table_header' || node.type.name === 'table_cell') {
            cellPos = pos
            return false
          }
          return true
        })
        if (cellPos != null) {
          view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(cellPos + 1))).scrollIntoView())
        }
      }
      break
    }
  }
}

class SlashMenuView {
  constructor(ctx, view, editorViewRef, mediaHandlerRef, mindmapHandlerRef, items, emptyLabel = '') {
    this.ctx = ctx
    this.view = view
    this.mediaHandlerRef = mediaHandlerRef
    this.mindmapHandlerRef = mindmapHandlerRef
    this.editorViewRef = editorViewRef
    this.items = items
    editorViewRef.current = view
    this.selectedIndex = 0
    this.filteredItems = [...items]
    this.emptyLabel = emptyLabel
    this.isVisible = false

    this.content = document.createElement('div')
    this.content.className = 'slash-menu'
    this.content.style.position = 'fixed'
    this.content.style.zIndex = '100'
    this.content.dataset.show = 'false'

    this.renderItems()

    this.provider = new SlashProvider({
      content: this.content,
      debounce: 50,
      shouldShow: (view) => {
        if (view.composing) return false
        const currentText = this.provider.getContent(
          view,
          (node) => ['paragraph', 'heading'].includes(node.type.name)
        )
        if (currentText == null) return false
        const { selection } = view.state
        if (!(selection instanceof TextSelection)) return false
        const { $head } = selection
        if ($head.parentOffset !== $head.parent.content.size) return false
        if (!currentText.startsWith('/')) return false

        const filter = currentText.slice(1).toLowerCase()
        this.filteredItems = matchSlashItems(this.items, filter)
        this.selectedIndex = 0
        this.renderItems()
        return this.filteredItems.length > 0 || (!!this.emptyLabel && looksLikeCommandQuery(filter))
      },
      offset: 10,
    })
    this.provider.onShow = () => { this.isVisible = true }
    this.provider.onHide = () => { this.isVisible = false }

    this.update(view)
  }

  handleKey(event) {
    if (!this.isVisible) return false
    if (event.isComposing || event.keyCode === 229) return false
    // 「沒有符合的指令」只是提示：Enter、方向鍵都照常交給編輯器。
    if (this.filteredItems.length === 0) {
      if (event.key === 'Escape') {
        event.preventDefault()
        this.provider.hide()
        return true
      }
      return false
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this.selectedIndex = Math.min(this.selectedIndex + 1, this.filteredItems.length - 1)
      this.updateActiveItem()
      return true
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      this.selectedIndex = Math.max(this.selectedIndex - 1, 0)
      this.updateActiveItem()
      return true
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const item = this.filteredItems[this.selectedIndex]
      if (item) {
        executeSlashCommand(this.ctx, item.id, this.view, this.mediaHandlerRef, this.mindmapHandlerRef)
        this.provider.hide()
      }
      return true
    } else if (event.key === 'Escape') {
      event.preventDefault()
      this.provider.hide()
      return true
    }
    return false
  }

  renderItems() {
    this.content.innerHTML = ''
    if (this.filteredItems.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'slash-menu-empty'
      empty.textContent = this.emptyLabel
      this.content.appendChild(empty)
      return
    }
    this.filteredItems.forEach((item, i) => {
      const el = document.createElement('div')
      el.className = 'slash-menu-item' + (i === this.selectedIndex ? ' active' : '')
      // 用 textContent：程式碼區塊的圖示「</>」放進 innerHTML 會被當成標籤吃掉，圖示變成空白。
      const icon = document.createElement('span')
      icon.className = 'slash-menu-icon'
      icon.textContent = item.icon
      const label = document.createElement('div')
      label.className = 'slash-menu-label'
      label.textContent = item.label
      const desc = document.createElement('div')
      desc.className = 'slash-menu-desc'
      desc.textContent = item.desc
      const text = document.createElement('div')
      text.append(label, desc)
      el.append(icon, text)
      el.addEventListener('mouseenter', () => {
        this.selectedIndex = i
        this.updateActiveItem()
      })
      el.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        executeSlashCommand(this.ctx, item.id, this.view, this.mediaHandlerRef, this.mindmapHandlerRef)
        this.provider.hide()
      })
      this.content.appendChild(el)
    })
  }

  updateActiveItem() {
    const items = this.content.querySelectorAll('.slash-menu-item')
    items.forEach((el, i) => {
      el.classList.toggle('active', i === this.selectedIndex)
    })
    // Scroll selected item into view
    items[this.selectedIndex]?.scrollIntoView({ block: 'nearest' })
  }

  update(view) {
    this.view = view
    this.editorViewRef.current = view
    // Don't query or mutate menu state mid-IME — coordsAtPos / DOM writes
    // triggered here can drop in-flight composition characters on Windows.
    if (view.composing) return
    this.provider.update(view)
  }

  destroy() {
    this.provider.destroy()
    this.content.remove()
  }
}

// ── Cursor-anchored autocomplete list shared by the [[ and @ menus ──
// Subclasses fill `this.items`, and implement `labels(item)` → [title, sub]
// and `select(item)`.

class CursorMenu {
  constructor(className, emptyLabel) {
    this.emptyLabel = emptyLabel
    this.el = document.createElement('div')
    this.el.className = className
    this.el.style.display = 'none'
    document.body.appendChild(this.el)
    this.items = []
    this.selectedIndex = 0
    this.active = false
    this.triggerPos = null // doc position where the trigger text starts
    this.lastQuery = null
  }

  place(view) {
    const coords = view.coordsAtPos(view.state.selection.head)
    Object.assign(this.el.style, {
      position: 'fixed', left: coords.left + 'px', top: (coords.bottom + 4) + 'px', display: '', zIndex: '200',
    })
    // 游標靠近螢幕底部時，清單往上長；也別讓它超出右邊。
    const { width, height } = this.el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = 8
    if (coords.bottom + 4 + height > vh - gap && coords.top - 4 - height >= gap) {
      this.el.style.top = (coords.top - 4 - height) + 'px'
    }
    if (coords.left + width > vw - gap) {
      this.el.style.left = Math.max(gap, vw - gap - width) + 'px'
    }
  }

  hide() {
    this.active = false
    this.el.style.display = 'none'
    this.triggerPos = null
    this.lastQuery = null
  }

  render() {
    this.el.innerHTML = ''
    if (this.items.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'wikilink-menu-empty'
      empty.textContent = this.emptyLabel
      this.el.appendChild(empty)
      return
    }
    this.items.forEach((item, i) => {
      const row = document.createElement('div')
      row.className = 'wikilink-menu-item' + (i === this.selectedIndex ? ' active' : '')
      // Titles and names are user-controlled — build nodes with textContent
      // so markup in them can't inject HTML into the menu.
      const [titleText, subText] = this.labels(item)
      const title = document.createElement('span')
      title.className = 'wikilink-menu-title'
      title.textContent = titleText
      const sub = document.createElement('span')
      sub.className = 'wikilink-menu-slug'
      sub.textContent = subText
      row.append(title, sub)
      row.addEventListener('mouseenter', () => {
        this.selectedIndex = i
        this.render()
      })
      row.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.select(item)
      })
      this.el.appendChild(row)
    })
  }

  // Replace the trigger text (triggerPos..cursor) with `content`.
  replaceTrigger(content) {
    const { state } = this._view
    return state.tr.replaceWith(this.triggerPos, state.selection.head, content)
  }

  handleKeyDown(view, event) {
    if (!this.active) return false
    if (event.isComposing || event.keyCode === 229) return false
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) {
      event.preventDefault()
      this.selectedIndex = step > 0
        ? Math.min(this.selectedIndex + 1, this.items.length - 1)
        : Math.max(this.selectedIndex - 1, 0)
      this.render()
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (this.items.length === 0 && this.passEmptyEnter) return false
      event.preventDefault()
      const item = this.items[this.selectedIndex]
      if (item) this.select(item)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.hide()
      return true
    }
    return false
  }

  destroy() {
    this.el.remove()
  }
}

// ── Wikilink [[ autocomplete ──

class WikilinkMenu extends CursorMenu {
  constructor(emptyLabel) {
    super('wikilink-menu', emptyLabel)
    this.pages = []
    this._lastPagesCount = -1 // -1 forces a render on first show()
    this.loadPages()
  }

  async loadPages() {
    try {
      const res = await api.get('/pages')
      this.pages = (res.data.pages || res.data || []).map((p) => ({ slug: p.slug, title: p.title }))
    } catch { /* ignore */ }
  }

  show(view, from, query) {
    const unchanged = this.active && this.triggerPos === from && this.lastQuery === query
      && this._lastPagesCount === this.pages.length
    if (!unchanged) {
      // Re-render only when the query or page list changed; otherwise just re-position.
      this.lastQuery = query
      this._lastPagesCount = this.pages.length
      this.active = true
      this.triggerPos = from
      const q = query.toLowerCase()
      this.items = this.pages.filter(
        (p) => p.title.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q)
      ).slice(0, 8)
      this.selectedIndex = 0
      this.render()
    }
    this.place(view)
  }

  hide() {
    super.hide()
    this._lastPagesCount = -1
  }

  labels(page) {
    return [page.title, `/${page.slug}`]
  }

  select(page) {
    if (!this._view || this.triggerPos == null) return
    const { state, dispatch } = this._view
    const nodeType = state.schema.nodes.wikilink
    dispatch(this.replaceTrigger(nodeType
      ? nodeType.create({ slug: page.slug, display: page.title, transclusion: false })
      // Schema not registered yet — fall back to plain text so typing still works.
      : state.schema.text(`[[${page.slug}|${page.title}]]`)))
    this.hide()
  }
}

const wikilinkPluginKey = new PluginKey('wikilink-autocomplete')

// ── Mention `@` / `@@` autocomplete ──

class MentionMenu extends CursorMenu {
  constructor({ pageSlug, emptyLabel }) {
    super('wikilink-menu mention-menu', emptyLabel)
    this.pageSlug = pageSlug
    this.passEmptyEnter = true // Enter with no candidates types a newline
    this._fetchSeq = 0
  }

  async fetchCandidates(query, isGroup) {
    const seq = ++this._fetchSeq
    try {
      let users = []
      let groups = []
      // Without a page context we can't ACL-filter; fall back to the
      // generic user-search endpoint (already restricted to authenticated
      // users) so the editor still surfaces candidates while editing a
      // brand-new page. The actual notification still re-checks ACL.
      if (this.pageSlug) {
        const res = await api.get('/users/mentionable', {
          params: { page_slug: this.pageSlug, q: query },
        })
        users = res.data.users || []
        groups = res.data.groups || []
      } else {
        const res = await api.get('/users/search', { params: { q: query, limit: 10, active_only: true } })
        users = (res.data || []).map((u) => ({ username: u.username, display_name: u.display_name || '' }))
      }
      // Drop out-of-order responses so a slow earlier request can't paint
      // stale rows over a fresher one.
      if (seq !== this._fetchSeq) return
      this.items = isGroup
        ? groups.map((g) => ({ kind: 'group', name: g.name, sub: g.description }))
        : users.map((u) => ({ kind: 'user', name: u.username, sub: u.display_name }))
      this.selectedIndex = 0
      this.render()
    } catch {
      // ignore — autocomplete is best-effort
    }
  }

  show(view, triggerPos, query, isGroup) {
    this.active = true
    this.triggerPos = triggerPos
    this.lastQuery = query
    this.place(view)
    this.fetchCandidates(query, isGroup)
  }

  labels(item) {
    return [`${item.kind === 'group' ? '@@' : '@'}${item.name}`, item.sub || '']
  }

  select(item) {
    if (!this._view || this.triggerPos == null) return
    const { state, dispatch } = this._view
    const nodeType = state.schema.nodes.mention
    if (!nodeType) {
      dispatch(this.replaceTrigger(state.schema.text(`${this.labels(item)[0]} `)))
    } else {
      // Insert the node + a trailing space so the user can keep typing
      // without the next keystroke being absorbed into the atom node.
      const tr = this.replaceTrigger(nodeType.create({ name: item.name, group: item.kind === 'group' }))
      tr.insertText(' ', tr.mapping.map(state.selection.head))
      dispatch(tr)
    }
    this.hide()
  }
}

const mentionPluginKey = new PluginKey('mention-autocomplete')

/** A ```mindmap block as the editor shows it: the drawn map, clicked to edit. */
function EditorMindmap({ block, onEdit }) {
  const { t } = useTranslation()
  return (
    <div role="button" aria-label={t('mindmap.editBlock')} title={t('mindmap.editBlock')} className="cursor-pointer" onClick={onEdit}>
      <MindmapView content={block.content} layout={block.layout} />
    </div>
  )
}

// 和 prosemirror-history 的判斷一樣：appendTransaction 補上的變動跟著觸發它的那筆。
// 載入時 Milkdown 補標題 id（不進歷史），結尾在程式碼後補的空段落就不該算成使用者的編輯
function isUserEdit(tr) {
  if (tr.getMeta('addToHistory') === false) return false
  const root = tr.getMeta('appendedTransaction')
  return !root || root.getMeta('addToHistory') !== false
}

const Editor = forwardRef(function Editor({ defaultValue = '', onChange, changeDelay, onMediaPickerOpen, onMindmapOpen, onMindmapEdit, onTabOut, onReady, pageSlug = null }, ref) {
  const { t } = useTranslation()
  const editorRef = useRef(null)
  const containerRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const changeDelayRef = useRef(changeDelay)
  const onReadyRef = useRef(onReady)
  const mediaHandlerRef = useRef(onMediaPickerOpen)
  const mindmapHandlerRef = useRef(onMindmapOpen)
  const onMindmapEditRef = useRef(onMindmapEdit)
  const mindmapPosOfRef = useRef(null)
  // id -> { dom, block } for every ```mindmap block the editor currently draws
  const [mindmapNodes, setMindmapNodes] = useState({})
  const onTabOutRef = useRef(onTabOut)
  const editorViewRef = useRef(null)
  // The slash menu and wikilink menu both render plain DOM (not React),
  // so they cannot read t() from context. Snapshot translated strings into
  // refs before the editor's init effect runs.
  const slashItemsRef = useRef(null)
  const slashEmptyRef = useRef('')
  const wikilinkEmptyRef = useRef('')
  const mentionEmptyRef = useRef('')
  const tableTooltipLabelsRef = useRef(null)
  const formatLabelsRef = useRef(null)
  const imageTooltipLabelsRef = useRef(null)
  const imageUploadLabelsRef = useRef(null)
  const codeLanguageLabelsRef = useRef(null)
  const pageSlugRef = useRef(pageSlug)
  useEffect(() => { pageSlugRef.current = pageSlug }, [pageSlug])
  useEffect(() => {
    slashItemsRef.current = buildSlashItems(t)
    slashEmptyRef.current = t('slash.empty')
    wikilinkEmptyRef.current = t('slash.wikilinkEmpty')
    mentionEmptyRef.current = t('mention.empty', 'No matches')
    formatLabelsRef.current = {
      toolbar: t('formatToolbar.toolbar'),
      bold: t('formatToolbar.bold', { shortcut: formatShortcut('Mod-b') }),
      italic: t('formatToolbar.italic', { shortcut: formatShortcut('Mod-i') }),
      strike: t('formatToolbar.strike', { shortcut: formatShortcut('Mod-Alt-x') }),
      code: t('formatToolbar.code', { shortcut: formatShortcut('Mod-e') }),
      link: t('formatToolbar.link', { shortcut: formatShortcut('Mod-k') }),
      linkPlaceholder: t('formatToolbar.linkPlaceholder'),
      apply: t('formatToolbar.apply'),
      removeLink: t('formatToolbar.removeLink'),
    }
    tableTooltipLabelsRef.current = {
      addRowAbove: t('tableTooltip.addRowAbove'),
      addRowBelow: t('tableTooltip.addRowBelow'),
      addColLeft: t('tableTooltip.addColLeft'),
      addColRight: t('tableTooltip.addColRight'),
      deleteRow: t('tableTooltip.deleteRow'),
      deleteCol: t('tableTooltip.deleteCol'),
      deleteTable: t('tableTooltip.deleteTable'),
    }
    imageTooltipLabelsRef.current = {
      toolbar: t('imageTooltip.toolbar'),
      inline: t('imageTooltip.inline'),
      wrapLeft: t('imageTooltip.wrapLeft'),
      center: t('imageTooltip.center'),
      wrapRight: t('imageTooltip.wrapRight'),
      widthAuto: t('imageTooltip.widthAuto'),
      width: t('imageTooltip.width'),
      rotate: t('imageTooltip.rotate'),
      tilt: t('imageTooltip.tilt'),
      tiltReset: t('imageTooltip.tiltReset'),
      narrowNote: t('imageTooltip.narrowNote'),
    }
    codeLanguageLabelsRef.current = {
      language: t('codeLanguage.label'),
      plain: t('codeLanguage.plain'),
    }
    imageUploadLabelsRef.current = {
      uploading: (name) => t('imageUpload.uploading', { name }),
      failed: (name, reason) => t(reason ? 'imageUpload.failed' : 'imageUpload.failedNoReason', { name, reason }),
      dismiss: t('imageUpload.dismiss'),
    }
  }, [t])

  useEffect(() => {
    onChangeRef.current = onChange
    changeDelayRef.current = changeDelay
    onReadyRef.current = onReady
  })

  useEffect(() => {
    mediaHandlerRef.current = onMediaPickerOpen || null
  }, [onMediaPickerOpen])

  useEffect(() => {
    mindmapHandlerRef.current = onMindmapOpen || null
  }, [onMindmapOpen])

  useEffect(() => {
    onMindmapEditRef.current = onMindmapEdit || null
  }, [onMindmapEdit])

  useEffect(() => {
    onTabOutRef.current = onTabOut || null
  }, [onTabOut])

  useImperativeHandle(ref, () => ({
    insertText(text) {
      const view = editorViewRef.current
      if (!view) return
      const { state, dispatch } = view
      const pos = state.selection.from
      dispatch(state.tr.insertText(text, pos))
    },
    focus() {
      const view = editorViewRef.current
      if (!view) return
      view.focus()
    },
    insertMindmap(block) {
      const view = editorViewRef.current
      if (!view) return
      insertMindmapBlock(view, block)
    },
    updateMindmap(id, block) {
      const view = editorViewRef.current
      if (!view) return
      replaceMindmapBlockAt(view, mindmapPosOfRef.current?.(id), block)
    },
    getMarkdown() {
      const editor = editorRef.current
      if (!editor) return null
      let md = null
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        md = ctx.get(serializerCtx)(view.state.doc)
      })
      return md
    },
  }), [])

  useEffect(() => {
    if (!containerRef.current) return

    let cancelled = false
    const slash = slashFactory('slash-menu')
    const mindmapNodeViews = createMindmapNodeViews({
      mount: (id, dom, block) => setMindmapNodes((prev) => ({ ...prev, [id]: { dom, block } })),
      update: (id, block) =>
        setMindmapNodes((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], block } } : prev)),
      unmount: (id) =>
        setMindmapNodes((prev) => {
          const next = { ...prev }
          delete next[id]
          return next
        }),
    })
    mindmapPosOfRef.current = mindmapNodeViews.posOf

    // Create wikilink plugin per editor instance to avoid stale DOM references
    const wikilinkMenu = new WikilinkMenu(wikilinkEmptyRef.current)
    const wikilinkPlugin = $prose(() => {
      return new Plugin({
        key: wikilinkPluginKey,
        props: {
          handleKeyDown(view, event) {
            return wikilinkMenu.handleKeyDown(view, event)
          },
        },
        view(editorView) {
          wikilinkMenu._view = editorView
          return {
            update(view) {
              wikilinkMenu._view = view
              // Bail during IME composition: coordsAtPos + DOM writes from
              // show()/hide() can disturb the active composition on Windows,
              // making characters disappear and the cursor jump.
              if (view.composing) return
              const { state } = view
              const { selection } = state
              if (!(selection instanceof TextSelection)) {
                wikilinkMenu.hide()
                return
              }

              const { $head } = selection
              const textBefore = $head.parent.textContent.slice(0, $head.parentOffset)

              const lastOpen = textBefore.lastIndexOf('[[')
              if (lastOpen === -1) {
                wikilinkMenu.hide()
                return
              }
              const afterOpen = textBefore.slice(lastOpen + 2)
              if (afterOpen.includes(']]')) {
                wikilinkMenu.hide()
                return
              }

              const query = afterOpen.split('|')[0]
              const blockStart = $head.pos - $head.parentOffset
              const triggerPos = blockStart + lastOpen

              wikilinkMenu.show(view, triggerPos, query)
            },
            destroy() {
              wikilinkMenu.destroy()
            },
          }
        },
      })
    })

    const mentionMenu = new MentionMenu({
      pageSlug: pageSlugRef.current,
      emptyLabel: mentionEmptyRef.current,
    })
    const mentionPlugin = $prose(() => {
      return new Plugin({
        key: mentionPluginKey,
        props: {
          handleKeyDown(view, event) {
            return mentionMenu.handleKeyDown(view, event)
          },
        },
        view(editorView) {
          mentionMenu._view = editorView
          return {
            update(view) {
              mentionMenu._view = view
              if (view.composing) return
              const { state } = view
              const { selection } = state
              if (!(selection instanceof TextSelection)) {
                mentionMenu.hide()
                return
              }
              const { $head } = selection
              const textBefore = $head.parent.textContent.slice(0, $head.parentOffset)

              // Find the latest `@` (or `@@`) start that is followed only by
              // mention-name chars up to the cursor. Stop on whitespace or
              // anything outside `[A-Za-z0-9_.-@]` so a previous mention on
              // the same line doesn't keep the menu open forever. `.` keeps
              // the menu open through dotted names like `@john.doe`.
              let i = textBefore.length - 1
              while (i >= 0 && /[A-Za-z0-9_.-]/.test(textBefore[i])) i--
              if (i < 0 || textBefore[i] !== '@') {
                mentionMenu.hide()
                return
              }
              // Name must start with alphanum (matches the renderer/server
              // regex). `@-bob` typed mid-word is junk, hide rather than
              // surface a mention that won't ever resolve.
              const firstNameChar = textBefore[i + 1]
              if (firstNameChar !== undefined && !/[A-Za-z0-9]/.test(firstNameChar)) {
                mentionMenu.hide()
                return
              }
              let triggerStart = i
              let isGroup = false
              if (i > 0 && textBefore[i - 1] === '@') {
                triggerStart = i - 1
                isGroup = true
              }
              // Boundary check: char before `@` (or `@@`) must not be word/@//.
              if (triggerStart > 0) {
                const prev = textBefore[triggerStart - 1]
                if (/[A-Za-z0-9_@/]/.test(prev)) {
                  mentionMenu.hide()
                  return
                }
              }

              const query = textBefore.slice(i + 1)
              const blockStart = $head.pos - $head.parentOffset
              const triggerPos = blockStart + triggerStart

              if (mentionMenu.active && mentionMenu.triggerPos === triggerPos && mentionMenu.lastQuery === query) {
                return  // already showing this exact state
              }
              mentionMenu.show(view, triggerPos, query, isGroup)
            },
            destroy() {
              mentionMenu.destroy()
            },
          }
        },
      })
    })

    const tabOutPlugin = $prose(() => {
      return new Plugin({
        props: {
          handleKeyDown(view, event) {
            if (event.key !== 'Tab' || event.shiftKey) return false
            if (event.isComposing || event.keyCode === 229) return false
            if (!onTabOutRef.current) return false
            const { $from } = view.state.selection
            for (let depth = $from.depth; depth >= 0; depth--) {
              const name = $from.node(depth).type.name
              if (['list_item', 'bullet_list', 'ordered_list', 'code_block', 'table'].includes(name)) {
                return false
              }
            }
            event.preventDefault()
            onTabOutRef.current()
            return true
          },
        },
      })
    })

    // On Windows, the Enter that confirms an IME selection can surface as a
    // stray keydown fired right after compositionend (isComposing already
    // false), which ProseMirror's default Enter handler would turn into a
    // spurious block split. Suppress only that stray Enter — scoped to a
    // short window after compositionend — and never an Enter that is still
    // part of an active composition (see imeGuard.js for the rationale).
    const compositionGuardPlugin = $prose(() => {
      let lastCompositionEndAt = NO_COMPOSITION
      return new Plugin({
        props: {
          handleDOMEvents: {
            compositionend(_view, _event) {
              lastCompositionEndAt = performance.now()
              return false
            },
          },
          handleKeyDown(_view, event) {
            if (isStrayPostCompositionEnter(event, lastCompositionEndAt, performance.now())) {
              event.preventDefault()
              return true
            }
            return false
          },
        },
      })
    })

    // Emits `onChange(markdown)` after an adaptive debounce (see
    // changeEmitter.js). Replaces Milkdown's listener plugin, whose fixed
    // 200ms delay made live previews lag behind typing. Mirrors its filters:
    // only doc changes that enter history, and only when the doc differs
    // from what was last emitted.
    const changePlugin = $prose((ctx) => {
      let emittedDoc = null
      let pendingDoc = null
      const emitter = createChangeEmitter({
        getMinDelay: () => changeDelayRef.current,
        flush: () => {
          if (!pendingDoc || emittedDoc?.eq(pendingDoc)) return
          // Skip parent state updates while IME composition is active —
          // the React re-render they trigger can interrupt composition on
          // Windows. Retry later so the committed text still reaches
          // onChange even if compositionend dispatches no new transaction.
          if (editorViewRef.current?.composing) {
            emitter.schedule()
            return
          }
          const markdown = ctx.get(serializerCtx)(pendingDoc)
          emittedDoc = pendingDoc
          pendingDoc = null
          onChangeRef.current?.(markdown)
        },
      })
      return new Plugin({
        key: new PluginKey('JUSTWIKI_CHANGE_EMITTER'),
        state: {
          init: (_, state) => {
            emittedDoc = state.doc
            return null
          },
          apply: (tr) => {
            if (!tr.docChanged || !isUserEdit(tr)) return null
            pendingDoc = tr.doc
            emitter.schedule()
            return null
          },
        },
        view: () => ({ destroy: () => emitter.cancel() }),
      })
    })

    const init = async () => {
      const editor = await MilkdownEditor.make()
        .config((ctx) => {
          ctx.set(rootCtx, containerRef.current)
          ctx.set(defaultValueCtx, defaultValue)
          // 編輯區直接套閱讀頁的排版規則（字級、行高、間距、表格、圖片框），存檔前後的換行才會一樣
          ctx.update(editorViewOptionsCtx, (prev) => ({ ...prev, attributes: { ...prev.attributes, class: 'markdown-viewer' } }))
          let slashMenuView = null
          ctx.set(slash.key, {
            view: (editorView) => {
              slashMenuView = new SlashMenuView(ctx, editorView, editorViewRef, mediaHandlerRef, mindmapHandlerRef, slashItemsRef.current, slashEmptyRef.current)
              return slashMenuView
            },
            props: {
              handleKeyDown(view, event) {
                return slashMenuView?.handleKey(event) ?? false
              },
            },
          })
        })
        .use(tablePasteExpand)
        .use(tableKeys)
        .use(commonmark)
        .use(codeBlockWithMeta)
        .use(codeLanguage(codeLanguageLabelsRef.current))
        .use(codeColors)
        .use(mermaidPreview)
        .use(imageLayout)
        .use(mindmapNodeViews.view)
        .use(mindmapKeys)
        .use(gfm)
        .use(taskCheckboxes)
        .use(math)
        .use(trailingParagraph)
        .use(calloutDecorations)
        .use(stickyNotes)
        .use(blockHints)
        .use(footnoteNotes)
        .use(wideBlocks)
        .use(changePlugin)
        // 排在 clipboard 之前：貼上的若是圖檔就上傳，不讓它被當成 HTML 裡的外部圖片貼進來
        .use(imageUpload({ upload: uploadImage, labels: imageUploadLabelsRef.current }))
        .use(clipboard)
        .use(history)
        .use(slash)
        .use(wikilink)
        .use(transclusionView)
        .use(linkInputRule)
        .use(wikilinkPlugin)
        .use(mention)
        .use(mentionPlugin)
        .use(tabOutPlugin)
        .use(compositionGuardPlugin)
        .use(typingRoom)
        .use(tableTooltip(tableTooltipLabelsRef.current))
        .use(formatToolbar(formatLabelsRef.current))
        .use(imageTooltip(imageTooltipLabelsRef.current))
        .create()

      // StrictMode: if cleanup ran while we were awaiting, destroy immediately
      if (cancelled) {
        editor.destroy()
        return
      }
      editorRef.current = editor
      onReadyRef.current?.()
    }

    init()

    return () => {
      cancelled = true
      if (editorRef.current) {
        editorRef.current.destroy()
        editorRef.current = null
      }
      editorViewRef.current = null
      // Clear leftover DOM from any editor
      if (containerRef.current) {
        containerRef.current.innerHTML = ''
      }
    }
  }, [])

  return (
    <>
      <div className="milkdown" ref={containerRef} />
      {Object.entries(mindmapNodes).map(([id, { dom, block }]) =>
        createPortal(
          <EditorMindmap
            block={block}
            onEdit={() => {
              if (editorViewRef.current) selectMindmapAt(editorViewRef.current, mindmapPosOfRef.current?.(id))
              onMindmapEditRef.current?.(id, block)
            }}
          />,
          dom,
          id,
        ),
      )}
    </>
  )
})

export default Editor
