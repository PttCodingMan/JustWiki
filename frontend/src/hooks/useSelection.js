import { useRef, useState } from 'react'

/**
 * Checkbox selection over the rows that can currently be selected, in display
 * order. Shift-toggling a row applies the same state to every row between it
 * and the previously toggled one.
 */
export default function useSelection(ids) {
  const [picked, setPicked] = useState(() => new Set())
  const anchor = useRef(null)
  const selected = ids.filter((id) => picked.has(id))
  // 清單重新載入、篩選或刪掉某列後，不在 ids 裡的要從選取裡移除；只是不算進來的話，它日後回到清單時會又變成已選取
  if (selected.length !== picked.size) setPicked(new Set(selected))
  const selectedSet = new Set(selected)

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
    isSelected: (id) => selectedSet.has(id),
    toggle,
    toggleAll: () => setPicked(all ? new Set() : new Set(ids)),
    replace: (next) => setPicked(new Set(next)),
  }
}
