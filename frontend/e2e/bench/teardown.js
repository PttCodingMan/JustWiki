import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BENCH } from '../../playwright.bench.config.js'

const here = dirname(fileURLToPath(import.meta.url))
const ENV = resolve(here, '../../../docs/bench/env.py')

const median = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b)
  if (!v.length) return null
  const m = v.length >> 1
  return Math.round((v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) * 10) / 10
}

// 每次執行各寫一行到 *.jsonl；這裡把同一情境、同一降速倍數的幾次取中位數，
// 和環境資訊一起寫成 smoothness.json，給 docs/bench/compare.py 比對。
export default async function teardown() {
  const records = readdirSync(BENCH.resultsDir)
    .filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => readFileSync(resolve(BENCH.resultsDir, f), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse))
  if (!records.length) return

  const groups = new Map()
  for (const r of records) {
    const key = `${r.scenario}\u0000${r.cpu_throttle}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  }
  const metrics = ['dropped_pct', 'longest_frame_ms', 'frames_over_33ms', 'frames_over_50ms', 'expected_frames',
    'loaf_count', 'loaf_blocking_ms', 'longest_loaf_ms', 'inp_ms', 'duration_ms']
  const scenarios = [...groups.values()].map((runs) => ({
    scenario: runs[0].scenario,
    cpu_throttle: runs[0].cpu_throttle,
    median: Object.fromEntries(metrics.map((m) => [m, median(runs.map((r) => r.metrics[m]))])),
    runs: runs.map((r) => r.metrics),
  }))

  const env = JSON.parse(execFileSync(BENCH.python, [ENV], { encoding: 'utf8' }))
  const browser = records.find((r) => r.browser)?.browser
  const result = {
    kind: 'smoothness',
    env: { ...env, browser, viewport: BENCH.viewport, device_scale_factor: BENCH.deviceScaleFactor,
      headless: BENCH.headless, runs: BENCH.runs, pages: BENCH.pages },
    scenarios,
  }
  const out = resolve(BENCH.resultsDir, 'smoothness.json')
  writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`)
  console.log(`\n流暢度結果：${out}`)
  for (const s of scenarios) {
    const m = s.median
    console.log(`  ${s.scenario.padEnd(18)} ${String(s.cpu_throttle).padStart(2)}×  掉幀 ${m.dropped_pct ?? '-'}%  最長一幀 ${m.longest_frame_ms ?? '-'} ms  INP ${m.inp_ms ?? '-'} ms`)
  }
}
