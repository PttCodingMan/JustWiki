import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { HIGHLIGHT_LANGUAGES } from '../../lib/codeHighlight'
import { isMindmapBlock } from './mindmapNodeView'

const key = new PluginKey('jw-code-language')
const SUGGESTIONS_ID = 'jw-code-languages'
// 閱讀頁不上色、但會把區塊畫成圖的語言
const DRAWN_LANGUAGES = ['mermaid']

// 圍欄那一行在語言之後的字是 meta，不屬於語言
const languageFrom = (text) => text.trim().split(/\s+/)[0].toLowerCase()

function suggestions() {
  let list = document.getElementById(SUGGESTIONS_ID)
  if (list) return list
  list = document.createElement('datalist')
  list.id = SUGGESTIONS_ID
  for (const name of [...HIGHLIGHT_LANGUAGES, ...DRAWN_LANGUAGES].sort()) {
    const option = document.createElement('option')
    option.value = name
    list.appendChild(option)
  }
  document.body.appendChild(list)
  return list
}

function fieldDOM(labels, language, view, getPos) {
  const field = document.createElement('input')
  field.type = 'text'
  field.className = 'code-lang'
  field.value = language
  field.placeholder = labels.plain
  field.setAttribute('aria-label', labels.language)
  field.setAttribute('list', suggestions().id)
  field.spellcheck = false
  field.autocapitalize = 'off'
  const fit = () => { field.size = Math.max(field.value.length, labels.plain.length, 4) }
  fit()

  // 語言一存進文件，這個輸入框就會被新的取代；它被移除時瀏覽器還會觸發一次 blur，
  // 那時它在文件裡已經沒有位置可查
  let replaced = false
  const commit = () => {
    if (replaced) return
    const next = languageFrom(field.value)
    field.value = next
    fit()
    if (next === language) return
    const pos = getPos() - 1
    const node = view.state.doc.nodeAt(pos)
    if (!node) return
    replaced = true
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: next }))
  }
  field.addEventListener('input', fit)
  field.addEventListener('blur', commit)
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
      view.focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      field.value = language
      fit()
      view.focus()
    }
  })
  return field
}

function buildDecorations(doc, labels) {
  const decorations = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return true
    if (!isMindmapBlock(node)) {
      const { language } = node.attrs
      decorations.push(Decoration.widget(pos + 1, (view, getPos) => fieldDOM(labels, language, view, getPos), {
        side: -1,
        // 語言沒變就沿用同一個輸入框，在區塊裡打字時不會重畫
        key: `code-lang:${language}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }))
    }
    return false
  })
  return DecorationSet.create(doc, decorations)
}

/**
 * Shows each code block's language in the block's top-left corner, where the
 * viewer prints it, as a field: type a language (or pick a suggestion) and
 * press Enter to change the fence. `labels` are `{ language, plain }`.
 */
export function codeLanguage(labels) {
  return $prose(() => new Plugin({
    key,
    state: {
      init: (_, state) => buildDecorations(state.doc, labels),
      apply: (tr, old) => (tr.docChanged ? buildDecorations(tr.doc, labels) : old),
    },
    props: {
      decorations: (state) => key.getState(state),
    },
  }))
}
