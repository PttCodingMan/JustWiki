// ProseMirror 的 Mod 和全站快捷鍵的 Ctrl/⌘ 在 Mac 上都是 ⌘；Mac 的 Ctrl+K、Ctrl+E 等是系統的游標操作，標籤寫 Ctrl 會讓人按錯
export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')

const MAC_SYMBOLS = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' }
const MAC_ORDER = ['Ctrl', 'Alt', 'Shift', 'Mod']

/** `Mod-Alt-x` → `⌥⌘X` on a Mac, `Ctrl+Alt+X` elsewhere (ProseMirror keymap notation). */
export function formatShortcut(keys) {
  const modifiers = keys.split('-')
  const key = modifiers.pop().toUpperCase()
  if (isMac()) return MAC_ORDER.filter((m) => modifiers.includes(m)).map((m) => MAC_SYMBOLS[m]).join('') + key
  return [...modifiers.map((m) => (m === 'Mod' ? 'Ctrl' : m)), key].join('+')
}
