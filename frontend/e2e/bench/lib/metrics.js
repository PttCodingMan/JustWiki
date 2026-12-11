// 從 Chrome trace 算出每一幀有沒有準時畫出來，再加上頁面裡量到的 long animation frame 和 INP。
//
// 掉幀用的是 Chrome 自己的 PipelineReporter 事件：每個 vsync 一筆，state 說明這一幀的下場
// （STATE_PRESENTED_ALL 準時畫完、STATE_PRESENTED_PARTIAL 只有合成器那部分趕上、
// STATE_DROPPED 整幀沒畫、STATE_NO_UPDATE_DESIRED 畫面沒有要更新）。
// 只看 requestAnimationFrame 量不到這些：只動 transform 的動畫不經過主執行緒。

const PRESENTED = 'STATE_PRESENTED_ALL'
const PARTIAL = 'STATE_PRESENTED_PARTIAL'
const DROPPED = 'STATE_DROPPED'

function rendererPid(events) {
  const renderers = new Set(events.filter((e) => e.ph === 'M' && e.name === 'process_name' && e.args?.name === 'Renderer').map((e) => e.pid))
  const counts = new Map()
  for (const e of events) {
    if (e.name === 'PipelineReporter' && e.ph === 'b' && renderers.has(e.pid)) counts.set(e.pid, (counts.get(e.pid) || 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

const median = (xs) => {
  const v = [...xs].sort((a, b) => a - b)
  return v.length ? v[v.length >> 1] : null
}

// 和 Chrome 自己算 smoothness 的方式一樣：只有 affects_smoothness 的幀沒畫好才算掉幀。
// 例如載入時文字晚一幀出現不算，動畫、捲動、rAF 卡住才算。
// 「有東西在動」的 vsync 才算進分母：有動畫、在捲動，或 Chrome 標記會影響流暢度。
function classify(reports) {
  const moving = reports.some((r) => r.affects_smoothness || r.has_main_animation || r.has_compositor_animation
    || (r.scroll_state && r.scroll_state !== 'SCROLL_NONE'))
  if (!moving) return 'idle'
  const missed = reports.some((r) => r.affects_smoothness && (r.state === DROPPED || r.state === PARTIAL))
  if (missed) return 'missed'
  return reports.some((r) => r.state === PRESENTED || r.state === PARTIAL) ? 'presented' : 'idle'
}

export function frameStats(events) {
  const pid = rendererPid(events)
  // 同一個 vsync 可能有好幾筆（主執行緒和合成器各一筆），合起來判斷
  const bySeq = new Map()
  for (const e of events) {
    if (e.name !== 'PipelineReporter' || e.ph !== 'b' || e.pid !== pid) continue
    const r = e.args?.frame_reporter ?? e.args?.chrome_frame_reporter
    if (!r?.state || r.frame_sequence === undefined) continue
    if (!bySeq.has(r.frame_sequence)) bySeq.set(r.frame_sequence, { seq: r.frame_sequence, ts: e.ts, reports: [] })
    bySeq.get(r.frame_sequence).reports.push(r)
  }
  const frames = [...bySeq.values()].sort((a, b) => a.seq - b.seq).map((f) => ({ ...f, kind: classify(f.reports) }))
  if (frames.length < 2) return { expected_frames: 0, dropped_pct: null, longest_frame_ms: null, frames_over_33ms: 0, frames_over_50ms: 0 }

  // 一個 vsync 多長：相鄰序號的時間差取中位數（60 Hz 約 16.7 ms，120 Hz 約 8.3 ms）
  const gaps = []
  for (let i = 1; i < frames.length; i++) {
    const ds = frames[i].seq - frames[i - 1].seq
    if (ds > 0) gaps.push((frames[i].ts - frames[i - 1].ts) / ds / 1000)
  }
  const vsync = median(gaps)

  // 連續沒畫好的幀，算在下一個畫好的幀頭上：中間卡了 k 幀，那一幀就花了 (k+1) 個 vsync
  let expected = 0, missed = 0, streak = 0, longest = 0, over33 = 0, over50 = 0
  // 一幀從上一次畫好到這次畫好花了多久
  const shown = (ms) => {
    longest = Math.max(longest, ms)
    if (ms > 33.4) over33++
    if (ms > 50) over50++
  }
  for (const f of frames) {
    if (f.kind === 'missed') { expected++; missed++; streak++; continue }
    if (f.kind === 'presented') { expected++; shown((streak + 1) * vsync) } else if (streak) shown((streak + 1) * vsync)
    streak = 0
  }
  if (streak) shown((streak + 1) * vsync)
  const round = (x) => Math.round(x * 10) / 10
  return {
    vsync_ms: round(vsync),
    expected_frames: expected,
    dropped_pct: expected ? round((missed / expected) * 100) : null,
    longest_frame_ms: expected ? round(longest) : null,
    frames_over_33ms: over33,
    frames_over_50ms: over50,
  }
}

// 頁面載入前就掛上觀察器，把 long animation frame 和互動事件存在 window.__bench
export function observerScript() {
  window.__bench = { loaf: [], events: [] }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__bench.loaf.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration })
    }).observe({ type: 'long-animation-frame', buffered: true })
  } catch { /* 舊的 Chrome 沒有 LoAF */ }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.interactionId) window.__bench.events.push({ start: e.startTime, duration: e.duration, id: e.interactionId, name: e.name })
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true })
  } catch { /* 沒有 Event Timing API */ }
}

// since：performance.now() 的起點，只算這之後的
export async function pageStats(page, since) {
  return page.evaluate((since) => {
    const b = window.__bench || { loaf: [], events: [] }
    const loaf = b.loaf.filter((e) => e.start >= since)
    const byInteraction = new Map()
    for (const e of b.events.filter((e) => e.start >= since)) byInteraction.set(e.id, Math.max(byInteraction.get(e.id) || 0, e.duration))
    const durations = [...byInteraction.values()].sort((a, b) => b - a)
    // INP 的定義：互動少於 50 次時取最慢的那一次
    const round = (x) => Math.round(x * 10) / 10
    return {
      loaf_count: loaf.length,
      loaf_blocking_ms: round(loaf.reduce((s, e) => s + (e.blocking || 0), 0)),
      longest_loaf_ms: loaf.length ? round(Math.max(...loaf.map((e) => e.duration))) : 0,
      interactions: durations.length,
      inp_ms: durations.length ? round(durations[Math.floor(durations.length / 50)]) : null,
    }
  }, since)
}
