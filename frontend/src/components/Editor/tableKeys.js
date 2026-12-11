import { Plugin } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'
import { appendRowFromLastCell } from './tableOps'

// 最後一格沒有下一格，gfm 的 Tab 不處理，瀏覽器就把焦點移出編輯器，接著打的字全部落空
export const tableKeys = $prose(() => new Plugin({
  props: {
    handleKeyDown(view, event) {
      if (event.key !== 'Tab' || event.shiftKey) return false
      if (event.isComposing || event.keyCode === 229) return false
      const tr = appendRowFromLastCell(view.state)
      if (!tr) return false
      event.preventDefault()
      view.dispatch(tr.scrollIntoView())
      return true
    },
  },
}))
