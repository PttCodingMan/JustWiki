// Browser tests (e2e/): layout, focus and rendering that jsdom can't check.
// They run against the backend serving the production build in dist/, on a
// fresh database each run, so `npm run build` must run first (make test-e2e).
import { defineConfig, devices } from '@playwright/test'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const here = dirname(fileURLToPath(import.meta.url))
const PORT = 8199
const DATA_DIR = resolve(here, 'e2e/.data')
const PYTHON = process.env.E2E_PYTHON || resolve(here, '../backend/.venv/bin/python')

export const ADMIN = { username: 'admin', password: 'e2e-admin-password' }
export const STORAGE_STATE = resolve(here, 'e2e/.auth/admin.json')

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'list' : [['list'], ['html', { open: 'never' }]],
  globalSetup: './e2e/global-setup.js',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'en-US',
    storageState: STORAGE_STATE,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    // 每次從空的資料目錄起：上一輪留下的頁面不會影響這一輪
    command: `rm -rf "${DATA_DIR}" && "${PYTHON}" -m uvicorn app.main:app --app-dir ../backend --host 127.0.0.1 --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATA_DIR,
      DB_PATH: resolve(DATA_DIR, 'just-wiki.db'),
      FRONTEND_DIST_DIR: resolve(here, 'dist'),
      ADMIN_USER: ADMIN.username,
      ADMIN_PASS: ADMIN.password,
      SECRET_KEY: 'e2e-secret-key-not-for-production-0123456789',
    },
  },
})
