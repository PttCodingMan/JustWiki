import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

const __dirname = resolve(fileURLToPath(import.meta.url), '..')

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/localStorage.js', './src/test/setup.js'],
    // e2e/ 是 Playwright 的瀏覽器測試（npm run test:e2e）
    exclude: [...configDefaults.exclude, 'e2e/**'],
    // 固定在非 UTC 的時區跑：後端沒帶時區的時間若被當成本地時間，在 UTC 的機器上看不出差別
    env: { TZ: 'Asia/Taipei' },
  },
  // The automatic JSX runtime lets components (and `.test.jsx` tests) write
  // JSX without importing React. `@vitejs/plugin-react` handles this for the
  // dev/build pipeline; esbuild needs the same hint for test transforms.
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
})
