// 基準測試（e2e/bench/）：流暢度等要拿來跨版本比較的數字。和 e2e/ 的瀏覽器測試分開跑，
// CI 不會跑到；用 make bench-smooth 執行，結果寫進 test-results/bench/。
//
// 數字只能在同一台機器、同一個 Chrome 上比，所以預設用系統裝的 Chrome（channel: 'chrome'），
// 開視窗跑：headless 的 Chrome 沒有 GPU，blur、filter 這類效果會被放大很多。
// 沒有螢幕的機器（CI、容器）設 BENCH_HEADLESS=1，那樣量到的數字只能證明測試跑得動，不能當基準。
import { defineConfig } from '@playwright/test'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const here = dirname(fileURLToPath(import.meta.url))
const PORT = 8299
const DATA_DIR = resolve(here, 'e2e/.bench-data')
const PYTHON = process.env.E2E_PYTHON || resolve(here, '../backend/.venv/bin/python')
export const DEFAULT_PAGES = 300

export const BENCH = {
  python: PYTHON,
  admin: { username: 'admin', password: 'bench-admin-password' },
  storageState: resolve(here, 'e2e/.bench/admin.json'),
  fixture: resolve(here, 'e2e/.bench/fixture.json'),
  resultsDir: resolve(here, 'test-results/bench'),
  headless: process.env.BENCH_HEADLESS === '1',
  channel: process.env.BENCH_CHANNEL || 'chrome',
  viewport: { width: 1280, height: 800 },
  // MacBook Air 的螢幕是 2 倍；要跟實際使用一樣畫那麼多像素
  deviceScaleFactor: Number(process.env.BENCH_DPR || 2),
  // 每個情境在這些 CPU 降速倍數下各跑一輪（1 = 不降速）
  throttles: (process.env.BENCH_THROTTLES || '1,4,6').split(',').map(Number),
  runs: Number(process.env.BENCH_RUNS || 5),
  // 灌幾頁（docs/bench/seed_ui.py）；不是預設頁數時只跑標了 scale 的情境
  pages: Number(process.env.BENCH_PAGES || DEFAULT_PAGES),
}

export default defineConfig({
  testDir: 'e2e/bench',
  testMatch: '*.bench.js',
  // 一次只跑一個：同時跑會互搶 CPU，數字就不準了
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 15 * 60_000,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/bench' }]],
  outputDir: 'test-results/bench/artifacts',
  globalSetup: './e2e/bench/setup.js',
  globalTeardown: './e2e/bench/teardown.js',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: BENCH.channel,
    headless: BENCH.headless,
    viewport: BENCH.viewport,
    deviceScaleFactor: BENCH.deviceScaleFactor,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    storageState: BENCH.storageState,
    trace: 'off',
  },
  webServer: {
    command: `rm -rf "${DATA_DIR}" && "${PYTHON}" -m uvicorn app.main:app --app-dir ../backend --host 127.0.0.1 --port ${PORT} --log-level warning`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATA_DIR,
      DB_PATH: resolve(DATA_DIR, 'just-wiki.db'),
      MEDIA_DIR: resolve(DATA_DIR, 'media'),
      FRONTEND_DIST_DIR: resolve(here, 'dist'),
      ADMIN_USER: BENCH.admin.username,
      ADMIN_PASS: BENCH.admin.password,
      SECRET_KEY: 'bench-secret-key-not-for-production-0123456789',
    },
  },
})
