import { request } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BENCH } from '../../playwright.bench.config.js'

const here = dirname(fileURLToPath(import.meta.url))
const SEED = resolve(here, '../../../docs/bench/seed_ui.py')

// 伺服器每次都從空的資料目錄起，灌同一份資料（docs/bench/seed_ui.py），再登入一次存下 cookie。
export default async function setup(config) {
  const { baseURL } = config.projects[0].use
  mkdirSync(dirname(BENCH.fixture), { recursive: true })
  rmSync(BENCH.resultsDir, { recursive: true, force: true })
  mkdirSync(BENCH.resultsDir, { recursive: true })

  execFileSync(BENCH.python, [SEED, baseURL, BENCH.admin.password, BENCH.fixture, String(BENCH.pages)], { stdio: 'inherit' })

  const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL } })
  const res = await api.post('/api/auth/login', { data: BENCH.admin })
  if (!res.ok()) throw new Error(`bench login failed: ${res.status()} ${await res.text()}`)
  await api.storageState({ path: BENCH.storageState })
  await api.dispose()
}
