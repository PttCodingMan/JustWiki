// 用 Chrome DevTools Protocol 錄 performance trace，和 DevTools 的 Performance 面板錄的是同一種資料。
// 只有 Chromium 系的瀏覽器有。

const CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'benchmark',
  'rail',
  'cc',
  'viz',
  'toplevel',
]

export async function startTrace(cdp) {
  await cdp.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: { includedCategories: CATEGORIES, recordMode: 'recordContinuously' },
  })
}

export async function stopTrace(cdp) {
  const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done))
  await cdp.send('Tracing.end')
  const { stream } = await complete
  const chunks = []
  for (;;) {
    const { data, eof, base64Encoded } = await cdp.send('IO.read', { handle: stream, size: 1 << 20 })
    chunks.push(base64Encoded ? Buffer.from(data, 'base64').toString('utf8') : data)
    if (eof) break
  }
  await cdp.send('IO.close', { handle: stream })
  const parsed = JSON.parse(chunks.join(''))
  return Array.isArray(parsed) ? parsed : parsed.traceEvents
}
