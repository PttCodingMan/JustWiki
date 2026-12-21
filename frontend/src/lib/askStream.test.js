import { afterEach, describe, expect, it, vi } from 'vitest'
import { AskHttpError, askStream } from './askStream'

const encoder = new TextEncoder()
function streamOf(chunks) {
  return new ReadableStream({
    start(controller) {
      chunks.forEach((c) => controller.enqueue(encoder.encode(c)))
      controller.close()
    },
  })
}
async function collect(iterable) {
  const out = []
  for await (const item of iterable) out.push(item)
  return out
}

afterEach(() => vi.unstubAllGlobals())

describe('askStream', () => {
  it('posts the question and yields each event, however the bytes are split', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: streamOf([
        'event: delta\r\ndata: {"text": "先沖',
        '水"}\r\n\r\nevent: delta\ndata: {"text": " [1]"}\n\nevent: sour',
        'ces\ndata: {"cited": true, "sources": []}\n\nevent: done\ndata: {"refused": false}\n\n',
      ]),
    })
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal

    const events = await collect(askStream({ question: '燙到怎麼辦', history: [{ role: 'user', content: 'x' }], signal }))

    expect(events).toEqual([
      { event: 'delta', data: { text: '先沖水' } },
      { event: 'delta', data: { text: ' [1]' } },
      { event: 'sources', data: { cited: true, sources: [] } },
      { event: 'done', data: { refused: false } },
    ])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/ask')
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(signal)
    expect(JSON.parse(init.body)).toEqual({ question: '燙到怎麼辦', history: [{ role: 'user', content: 'x' }] })
  })

  it('keeps multi-byte characters split across chunks intact', async () => {
    const bytes = encoder.encode('event: delta\ndata: {"text": "燙"}\n\n')
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, 29))
        controller.enqueue(bytes.slice(29))
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, body }))
    expect(await collect(askStream({ question: 'q', history: [] }))).toEqual([{ event: 'delta', data: { text: '燙' } }])
  })

  it('throws the HTTP status when the server refuses the question', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429 }))
    await expect(collect(askStream({ question: 'q', history: [] }))).rejects.toEqual(new AskHttpError(429))
  })
})
