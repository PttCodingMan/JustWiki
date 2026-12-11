import { Plugin } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'

// 和閱讀頁一樣是停用的核取方塊後面接一個空格（lib/markdown.js 的 task list），版面才一致；
// 停用的方塊收不到滑鼠事件，點擊由外層接住
function checkboxDOM(checked) {
  const wrap = document.createElement('span')
  wrap.className = 'task-checkbox'
  wrap.contentEditable = 'false'
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.disabled = true
  box.checked = checked
  box.tabIndex = -1
  wrap.append(box, ' ')
  return wrap
}

function taskDecorations(doc) {
  const decorations = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'list_item' || node.attrs.checked == null) return true
    const first = node.firstChild
    if (first?.isTextblock) {
      const at = pos + 2
      const checked = !!node.attrs.checked
      decorations.push(Decoration.widget(at, () => checkboxDOM(checked), {
        side: -1,
        key: `task-${checked}`,
        ignoreSelection: true,
        itemPos: pos,
      }))
    }
    return true
  })
  return DecorationSet.create(doc, decorations)
}

function toggleAt(view, wrap) {
  const at = view.posAtDOM(wrap, 0)
  const $at = view.state.doc.resolve(at)
  for (let depth = $at.depth; depth > 0; depth--) {
    const node = $at.node(depth)
    if (node.type.name === 'list_item' && node.attrs.checked != null) {
      view.dispatch(view.state.tr.setNodeMarkup($at.before(depth), undefined, { ...node.attrs, checked: !node.attrs.checked }))
      return true
    }
  }
  return false
}

/**
 * Task list items show the checkbox the rendered page shows. Clicking it
 * ticks or unticks the task; the Markdown keeps its `[x]` / `[ ]` syntax.
 */
export const taskCheckboxes = $prose(() => new Plugin({
  props: {
    decorations: (state) => taskDecorations(state.doc),
    handleDOMEvents: {
      mousedown: (view, event) => {
        const wrap = event.target.closest?.('.task-checkbox')
        if (!wrap || !view.dom.contains(wrap)) return false
        event.preventDefault()
        return toggleAt(view, wrap)
      },
    },
  },
}))
