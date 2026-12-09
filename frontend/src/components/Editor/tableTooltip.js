import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'
import {
  locateTable,
  deleteTable,
  deleteRow,
  deleteColumn,
  addRow,
  addColumn,
} from './tableOps'
import { placeToolbar } from './floatingToolbar'

const cellKey = ({ table, rowIndex, colIndex }) => `${table.from}:${rowIndex}:${colIndex}`

class TableTooltip {
  constructor(labels) {
    this.labels = labels
    this.view = null
    this.location = null
    this.tableDom = null
    this.dismissedCell = null

    this.el = document.createElement('div')
    this.el.className = 'table-tooltip'
    this.el.style.display = 'none'
    this.el.style.position = 'fixed'
    this.el.style.zIndex = '150'
    // Stop mousedown from clearing the editor selection before the click fires.
    this.el.addEventListener('mousedown', (e) => e.preventDefault())
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.dismiss()) e.preventDefault()
    })

    this.actions = [
      { id: 'rowAbove', icon: '↑+', label: labels.addRowAbove, group: 'add' },
      { id: 'rowBelow', icon: '↓+', label: labels.addRowBelow, group: 'add' },
      { id: 'colLeft', icon: '←+', label: labels.addColLeft, group: 'add' },
      { id: 'colRight', icon: '→+', label: labels.addColRight, group: 'add' },
      { id: 'delRow', icon: '⨯—', label: labels.deleteRow, group: 'del' },
      { id: 'delCol', icon: '⨯│', label: labels.deleteCol, group: 'del' },
      { id: 'delTable', icon: '⨯▦', label: labels.deleteTable, group: 'del' },
    ]

    let prevGroup = null
    this.actions.forEach((action) => {
      if (prevGroup && prevGroup !== action.group) {
        const sep = document.createElement('div')
        sep.className = 'table-tooltip-sep'
        this.el.appendChild(sep)
      }
      prevGroup = action.group
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'table-tooltip-btn'
      if (action.group === 'del') btn.classList.add('is-danger')
      btn.title = action.label
      btn.setAttribute('aria-label', action.label)
      btn.textContent = action.icon
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.runAction(action.id)
      })
      this.el.appendChild(btn)
    })

    document.body.appendChild(this.el)

    this.onScrollOrResize = () => {
      if (this.location) this.reposition()
    }
    window.addEventListener('scroll', this.onScrollOrResize, true)
    window.addEventListener('resize', this.onScrollOrResize)
  }

  attach(view) {
    this.view = view
  }

  update(view) {
    this.view = view
    if (view.composing) return
    const next = locateTable(view.state)
    if (!next) {
      this.dismissedCell = null
      this.hide()
      return
    }
    if (this.dismissedCell !== cellKey(next)) this.dismissedCell = null
    if (this.dismissedCell) return
    this.location = next
    this.tableDom = view.nodeDOM(next.table.from) || null
    if (!this.tableDom || this.tableDom.nodeType !== 1) {
      this.hide()
      return
    }
    this.show()
  }

  show() {
    this.el.style.display = ''
    this.reposition()
  }

  hide() {
    this.location = null
    this.tableDom = null
    this.el.style.display = 'none'
  }

  reposition() {
    if (!this.tableDom) return
    placeToolbar(this.el, this.tableDom, this.view.dom, 6)
  }

  /** Close the toolbar until the cursor moves to another cell, and hand focus back to the editor. */
  dismiss() {
    if (!this.location) return false
    this.dismissedCell = cellKey(this.location)
    this.hide()
    this.view.focus()
    return true
  }

  runAction(id) {
    if (!this.view) return
    // Re-resolve the location from current state — `this.location` is from
    // the last `update`, which may be stale by the time the click fires
    // (e.g. after a previous add/delete shifted positions).
    const fresh = locateTable(this.view.state)
    if (!fresh) return

    const state = this.view.state
    let tr = null
    switch (id) {
      case 'rowAbove': tr = addRow(state, fresh, 'before'); break
      case 'rowBelow': tr = addRow(state, fresh, 'after'); break
      case 'colLeft':  tr = addColumn(state, fresh, 'before'); break
      case 'colRight': tr = addColumn(state, fresh, 'after'); break
      case 'delRow':   tr = deleteRow(state, fresh); break
      case 'delCol':   tr = deleteColumn(state, fresh); break
      case 'delTable': tr = deleteTable(state, fresh); break
      default: break
    }
    if (tr) this.view.dispatch(tr.scrollIntoView())
    this.view.focus()
  }

  destroy() {
    window.removeEventListener('scroll', this.onScrollOrResize, true)
    window.removeEventListener('resize', this.onScrollOrResize)
    this.el.remove()
  }
}

const tableTooltipKey = new PluginKey('jw-table-tooltip')

export function tableTooltip(labels) {
  return $prose(() => {
    let tooltip = null
    return new Plugin({
      key: tableTooltipKey,
      props: {
        handleKeyDown: (_view, event) => event.key === 'Escape' && !!tooltip?.dismiss(),
      },
      view(editorView) {
        tooltip = new TableTooltip(labels)
        tooltip.attach(editorView)
        tooltip.update(editorView)
        return {
          update(view) {
            tooltip.update(view)
          },
          destroy() {
            tooltip.destroy()
            tooltip = null
          },
        }
      },
    })
  })
}
