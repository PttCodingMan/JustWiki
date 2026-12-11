import { useRef, useState } from 'react'

/**
 * Checkbox selection over the rows that can currently be selected, in display
 * order. Shift-toggling a row applies the same state to every row between it
 * and the previously toggled one.
 */
export default function useSelection(ids) {
  const [picked, setPicked] = useState(() => new Set())
  const anchor = useRef(null)
  // 清單重新載入、篩選或刪掉某列後，不在 ids 裡的就不算選取，免得批次動作碰到看不見的項目
  const selected = ids.filter((id) => picked.has(id))

  const toggle = (id, shiftKey = false) => {
    const on = !picked.has(id)
    const from = shiftKey ? ids.indexOf(anchor.current) : -1
    const to = ids.indexOf(id)
    const range = from === -1 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1)
    anchor.current = id
    setPicked((prev) => {
      const next = new Set(prev)
      for (const x of range) {
        if (on) next.add(x)
        else next.delete(x)
      }
      return next
    })
  }

  const all = ids.length > 0 && selected.length === ids.length

  return {
    selected,
    all,
    some: selected.length > 0 && !all,
    isSelected: (id) => picked.has(id),
    toggle,
    toggleAll: () => setPicked(all ? new Set() : new Set(ids)),
    replace: (next) => setPicked(new Set(next)),
  }
}
