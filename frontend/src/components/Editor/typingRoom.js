import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'

// 在長頁面的最後面打字時，ProseMirror 預設只把游標捲到剛好看得到（離螢幕底部
// 0–5px），[[、@ 和 / 的選單就會長在螢幕外。游標靠近上下邊緣時提早捲動，
// 並留一段空間；上方多留一些，避開固定在頂端的頁首和編輯工具列。
export const TYPING_ROOM = {
  threshold: { top: 120, bottom: 120, left: 0, right: 0 },
  margin: { top: 140, bottom: 200, left: 5, right: 5 },
}

export const typingRoom = $prose(() => new Plugin({
  key: new PluginKey('typing-room'),
  props: {
    scrollThreshold: TYPING_ROOM.threshold,
    scrollMargin: TYPING_ROOM.margin,
  },
}))
