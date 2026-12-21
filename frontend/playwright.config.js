// Browser tests (e2e/): layout, focus and rendering that jsdom can't check,
// plus end-to-end API checks against the real server. They run against the
// backend serving the production build in dist/, on a fresh database each
// run, so `npm run build` must run first (make test-e2e).
//
// Tests tagged @full are slow (layout matrices across every theme and width);
// make test-e2e skips them, make test-e2e-full (E2E_FULL=1) runs everything
// before a release. Set E2E_FULL=1 to run a @full test on its own too.
import { defineConfig, devices } from '@playwright/test'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const here = dirname(fileURLToPath(import.meta.url))
// 同一台機器同時跑兩份（例如兩個 worktree）時用 E2E_PORT 錯開，資料與登入狀態也跟著分開
const PORT = Number(process.env.E2E_PORT || 8199)
const DATA_DIR = resolve(here, `e2e/.data-${PORT}`)
export const PYTHON = process.env.E2E_PYTHON || resolve(here, '../backend/.venv/bin/python')

// 寫在 project 上而不是命令列的 --grep-invert：global 依賴 chromium，Playwright 不會對被依賴的 project 套用命令列篩選
const SKIP_FULL = process.env.E2E_FULL === '1' ? undefined : /@full/

// 問答用的假模型服務（backend/tests/fake_model_server.py），和測試實例一樣依 E2E_PORT 錯開
export const MODEL_PORT = PORT + 1000
export const MODEL_URL = `http://127.0.0.1:${MODEL_PORT}`

export const ADMIN = { username: 'admin', password: 'e2e-admin-password' }
export const STORAGE_STATE = resolve(here, `e2e/.auth/admin-${PORT}.json`)

// 測試實例的設定；e2e/global/static-site.spec.js 用同一份設定對它的資料庫建出靜態網站
export const SERVER_ENV = {
  DATA_DIR,
  DB_PATH: resolve(DATA_DIR, 'just-wiki.db'),
  // 不指定的話會落在後端預設的 ./data/media，跨次執行留著舊檔，測得到上一輪的圖片
  MEDIA_DIR: resolve(DATA_DIR, 'media'),
  FRONTEND_DIST_DIR: resolve(here, 'dist'),
  ADMIN_USER: ADMIN.username,
  ADMIN_PASS: ADMIN.password,
  SECRET_KEY: 'e2e-secret-key-not-for-production-0123456789',
  // 登入每個 IP 每分鐘只能試 5 次；測試登入時各自帶不同的 X-Forwarded-For（helpers.js 的 clientIp）
  TRUST_PROXY: 'true',
  ASK_BASE_URL: `${MODEL_URL}/v1`,
  ASK_START_HINT: 'Run start-model.sh again.',
  // 瀏覽器測試連續提問，不測限流（後端測試有測）
  ASK_RATE_LIMIT_PER_MINUTE: '0',
}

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
  projects: [
    { name: 'chromium', testIgnore: 'global/**', grepInvert: SKIP_FULL, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // 會改全站設定（強制 MFA、首頁、登入限制）的測試：其他測試全部跑完後才一個一個跑，不會影響彼此
    {
      name: 'global',
      testMatch: 'global/**/*.spec.js',
      dependencies: ['chromium'],
      workers: 1,
      grepInvert: SKIP_FULL,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    {
      // 每次從空的資料目錄起：上一輪留下的頁面不會影響這一輪
      command: `rm -rf "${DATA_DIR}" && "${PYTHON}" -m uvicorn app.main:app --app-dir ../backend --host 127.0.0.1 --port ${PORT}`,
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: SERVER_ENV,
    },
    {
      command: `"${PYTHON}" ../backend/tests/fake_model_server.py --port ${MODEL_PORT}`,
      url: `${MODEL_URL}/v1/models`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
})
