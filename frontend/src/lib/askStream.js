// POST /api/ask answers with Server-Sent Events. EventSource only does GET,
// so the stream is read from fetch.

export class AskHttpError extends Error {
  constructor(status) {
    super(`ask failed: ${status}`)
    this.status = status
  }
}

function parseEvent(block) {
  let event = 'message'
  const data = []
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
  }
  return data.length ? { event, data: JSON.parse(data.join('\n')) } : null
}

/** The events of one answer: `{event, data}` for delta, sources, done and error. */
export async function* askStream({ question, history, signal }) {
  const res = await fetch('/api/ask', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, history }),
    signal,
  })
  if (!res.ok) throw new AskHttpError(res.status)

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n')
    let end
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const parsed = parseEvent(buffer.slice(0, end))
      buffer = buffer.slice(end + 2)
      if (parsed) yield parsed
    }
    if (done) return
  }
}
