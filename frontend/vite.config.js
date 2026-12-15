import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// Read the repo-root VERSION at build time. The Docker build stage keeps the
// same layout (/src/frontend + /src/VERSION), so `../VERSION` resolves in dev,
// CI and the image alike. Fall back to "0.0.0" if it's missing.
function readVersion() {
  try {
    return readFileSync(resolve(here, '../VERSION'), 'utf8').trim() || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const APP_VERSION = readVersion()

// 同一份建置結果也拿來發布靜態網站，站台可能放在子路徑（GitHub Pages 的 /<repo>/）。
// 建置時不知道那個路徑，所以 JS 裡的資源網址在執行時才從 HTML 入口的
// <meta name="justwiki-static">（見 src/lib/staticSite.js）取；CSS 裡的用相對路徑。
const RUNTIME_BASE = `(document.querySelector('meta[name="justwiki-static"]')?.getAttribute('content') || '/')`

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  experimental: {
    renderBuiltUrl(filename, { hostType }) {
      if (hostType === 'js') return { runtime: `${RUNTIME_BASE} + ${JSON.stringify(filename)}` }
      if (hostType === 'css') return { relative: true }
      return undefined
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
})
