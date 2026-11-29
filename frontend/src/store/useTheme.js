import { create } from 'zustand'

export const themes = {
  journal: {
    name: 'Journal',
    dark: false,
    preview: ['#f4f2ec', '#fcfbf8', '#24406b', '#c9d3b6'],
  },
  lamplight: {
    name: 'Lamplight',
    dark: true,
    preview: ['#1b1a18', '#232220', '#a9bfde', '#4b5741'],
  },
  light: {
    name: 'Light',
    dark: false,
    preview: ['#ffffff', '#f8fafc', '#2563eb', '#1d4ed8'],
  },
  dark: {
    name: 'Dark',
    dark: true,
    preview: ['#0f172a', '#1e293b', '#3b82f6', '#60a5fa'],
  },
  lavender: {
    name: 'Lavender',
    dark: false,
    preview: ['#f2eae0', '#bda6ce', '#9b8ec7', '#b4d3d9'],
  },
  forest: {
    name: 'Forest',
    dark: true,
    preview: ['#091413', '#285a48', '#408a71', '#b0e4cc'],
  },
  rose: {
    name: 'Rose',
    dark: false,
    preview: ['#fff5f8', '#fbc3c1', '#faacbf', '#fe81d4'],
  },
  ocean: {
    name: 'Ocean',
    dark: true,
    preview: ['#1a3263', '#547792', '#efd2b0', '#ffc570'],
  },
  sand: {
    name: 'Sand',
    dark: false,
    preview: ['#f3e4c9', '#babf94', '#bfa28c', '#a98b76'],
  },
  sunset: {
    name: 'Sunset',
    dark: true,
    preview: ['#1a1410', '#c44a3a', '#d97a2b', '#f2d479'],
  },
  nord: {
    name: 'Nord',
    dark: true,
    preview: ['#021a54', '#0d1a3a', '#ff85bb', '#ffcee3'],
  },
}

// Reading font. `sans` keeps the default system UI + CJK stack; the
// mono options swap both the body and display stacks (see index.css,
// `:root[data-font=…]`). Code blocks keep JetBrains Mono either way.
export const fonts = {
  sans: { name: 'System', mono: false },
  jetbrains: { name: 'JetBrains Mono', mono: true },
  plex: { name: 'IBM Plex Mono', mono: true },
}

const DEFAULT_FONT = 'sans'
const DEFAULT_LIGHT_THEME = 'journal'
const DEFAULT_DARK_THEME = 'lamplight'

function systemPrefersDark() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

function defaultTheme() {
  return systemPrefersDark() ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME
}

function applyFont(fontId) {
  document.documentElement.setAttribute('data-font', fontId)
}

function applyTheme(themeId) {
  const theme = themes[themeId] || themes[DEFAULT_LIGHT_THEME]
  const root = document.documentElement
  root.setAttribute('data-theme', themeId)
  root.classList.toggle('dark', theme.dark)
  // public/theme-init.js 在 React 載入前讀這個值，才能不靠主題清單就套上 .dark
  safeSet('theme-dark', theme.dark ? '1' : '0')
}

// Some privacy modes (Safari in private browsing, sandboxed iframes) throw on
// localStorage access. A throw at module-import time would crash the whole
// app before React ever renders, so we swallow the error and fall back to the
// default theme.
function safeGet(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Ignore — user can still switch themes in-memory for this session.
  }
}

const useTheme = create((set) => ({
  theme: safeGet('theme') || DEFAULT_LIGHT_THEME,
  dark: false,
  font: safeGet('font') || DEFAULT_FONT,

  setTheme: (themeId) => {
    safeSet('theme', themeId)
    applyTheme(themeId)
    set({ theme: themeId, dark: themes[themeId]?.dark ?? false })
  },

  setFont: (fontId) => {
    if (!fonts[fontId]) return
    safeSet('font', fontId)
    applyFont(fontId)
    set({ font: fontId })
  },

  init: () => {
    const saved = safeGet('theme')
    const themeId = saved && themes[saved] ? saved : defaultTheme()
    const savedFont = safeGet('font')
    const fontId = savedFont && fonts[savedFont] ? savedFont : DEFAULT_FONT
    applyTheme(themeId)
    applyFont(fontId)
    set({ theme: themeId, dark: themes[themeId]?.dark ?? false, font: fontId })
  },
}))

export default useTheme
