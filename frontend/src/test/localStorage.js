import { vi } from 'vitest'

// Mock localStorage
// 獨立成最先執行的 setup 檔：Node 25 起全域自帶 localStorage（沒給 --localstorage-file 時是 undefined），
// vitest 因此不會換成 jsdom 的版本；i18n 的語言偵測器只在初始化時檢查一次 localStorage，
// 要是 mock 晚於 i18n 載入，偵測器會永久當成不支援
const localStorageMock = (() => {
  let store = {}
  return {
    getItem: vi.fn((key) => store[key] || null),
    setItem: vi.fn((key, value) => {
      store[key] = value.toString()
    }),
    clear: vi.fn(() => {
      store = {}
    }),
    removeItem: vi.fn((key) => {
      delete store[key]
    }),
    get length() {
      return Object.keys(store).length
    },
    key: vi.fn((i) => Object.keys(store)[i] || null),
  }
})()

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
})
