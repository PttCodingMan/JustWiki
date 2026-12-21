import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))
vi.mock('../lib/askStream', async () => ({
  ...(await vi.importActual('../lib/askStream')),
  askStream: vi.fn(),
}))

import api from '../api/client'
import { AskHttpError, askStream } from '../lib/askStream'
import useAsk from './useAsk'

const SOURCE = { n: 1, slug: 'abc12345', title: '燒燙傷急救', heading: '沖', anchor: '沖', url: '/page/abc12345#%E6%B2%96' }

function scripted(events) {
  return async function* () {
    for (const e of events) yield e
  }
}
const entries = () => useAsk.getState().entries

beforeEach(() => {
  vi.clearAllMocks()
  useAsk.setState(useAsk.getInitialState(), true)
})

describe('useAsk', () => {
  it('reads whether asking is offered and whether the model answers', async () => {
    api.get.mockResolvedValue({ data: { enabled: true, available: false, start_hint: '點兩下啟動' } })
    await useAsk.getState().fetchStatus()
    expect(api.get).toHaveBeenCalledWith('/ask/status')
    expect(useAsk.getState().status).toEqual({ loaded: true, enabled: true, available: false, start_hint: '點兩下啟動' })
  })

  it('treats a failed status request as not offered', async () => {
    api.get.mockRejectedValue(new Error('offline'))
    await useAsk.getState().fetchStatus()
    expect(useAsk.getState().status).toMatchObject({ loaded: true, enabled: false })
  })

  it('builds the answer from the stream and keeps its sources', async () => {
    askStream.mockImplementation(scripted([
      { event: 'delta', data: { text: '先沖水' } },
      { event: 'delta', data: { text: ' [1]。' } },
      { event: 'sources', data: { cited: true, sources: [SOURCE] } },
      { event: 'done', data: { refused: false } },
    ]))

    await useAsk.getState().ask('  小孩燙到怎麼辦 ')

    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({
      question: '小孩燙到怎麼辦', text: '先沖水 [1]。', state: 'done', refused: false, cited: true, sources: [SOURCE],
    })
    expect(askStream.mock.calls[0][0]).toMatchObject({ question: '小孩燙到怎麼辦', history: [] })
  })

  it('sends finished exchanges as history, leaving out refusals and failures', async () => {
    askStream.mockImplementationOnce(scripted([
      { event: 'delta', data: { text: '先沖水 [1]。' } },
      { event: 'sources', data: { cited: true, sources: [SOURCE] } },
      { event: 'done', data: { refused: false } },
    ]))
    askStream.mockImplementationOnce(scripted([
      { event: 'delta', data: { text: '資料裡找不到這個問題的答案。' } },
      { event: 'sources', data: { cited: true, sources: [] } },
      { event: 'done', data: { refused: true } },
    ]))
    askStream.mockImplementationOnce(scripted([{ event: 'error', data: { code: 'model_error' } }]))
    askStream.mockImplementationOnce(scripted([{ event: 'done', data: { refused: false } }]))

    await useAsk.getState().ask('燙到怎麼辦')
    await useAsk.getState().ask('股票怎麼買')
    await useAsk.getState().ask('會壞掉的問題')
    await useAsk.getState().ask('然後呢')

    expect(entries().map((e) => e.state)).toEqual(['done', 'done', 'error', 'done'])
    expect(askStream.mock.calls[3][0].history).toEqual([
      { role: 'user', content: '燙到怎麼辦' },
      { role: 'assistant', content: '先沖水 [1]。' },
    ])
  })

  it('records why an answer failed and re-reads the status when the model is gone', async () => {
    api.get.mockResolvedValue({ data: { enabled: true, available: false, start_hint: '' } })
    askStream.mockImplementation(scripted([
      { event: 'delta', data: { text: '先' } },
      { event: 'error', data: { code: 'model_unavailable' } },
    ]))
    await useAsk.getState().ask('燙到怎麼辦')
    expect(entries()[0]).toMatchObject({ state: 'error', error: 'model_unavailable', text: '先' })
    expect(useAsk.getState().status.available).toBe(false)
  })

  it.each([[429, 'rate_limited'], [401, 'not_allowed'], [500, 'failed']])('maps HTTP %i to %s', async (status, error) => {
    // eslint-disable-next-line require-yield
    askStream.mockImplementation(async function* () { throw new AskHttpError(status) })
    await useAsk.getState().ask('燙到怎麼辦')
    expect(entries()[0]).toMatchObject({ state: 'error', error })
  })

  it('treats a connection that ends before "done" as a failure', async () => {
    askStream.mockImplementation(scripted([{ event: 'delta', data: { text: '先沖' } }]))
    await useAsk.getState().ask('燙到怎麼辦')
    expect(entries()[0]).toMatchObject({ state: 'error', error: 'failed' })
  })

  it('stops an answer in progress and keeps what was written', async () => {
    let aborted
    askStream.mockImplementation(async function* ({ signal }) {
      yield { event: 'delta', data: { text: '先沖水' } }
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    })

    const asking = useAsk.getState().ask('燙到怎麼辦')
    await vi.waitFor(() => expect(entries()[0].text).toBe('先沖水'))
    expect(useAsk.getState().writing).toBe(true)
    useAsk.getState().stop()
    await asking

    expect(aborted).toBe(true)
    expect(entries()[0]).toMatchObject({ state: 'stopped', text: '先沖水' })
    expect(useAsk.getState().writing).toBe(false)
  })

  it('ignores a second question while one is being answered, and blank ones', async () => {
    let release
    askStream.mockImplementation(async function* () {
      await new Promise((resolve) => { release = resolve })
      yield { event: 'done', data: { refused: false } }
    })
    const first = useAsk.getState().ask('燙到怎麼辦')
    await useAsk.getState().ask('第二題')
    await useAsk.getState().ask('   ')
    expect(entries()).toHaveLength(1)
    release()
    await first
  })

  it('asks a failed question again in place', async () => {
    askStream.mockImplementationOnce(scripted([{ event: 'error', data: { code: 'model_timeout' } }]))
    askStream.mockImplementationOnce(scripted([
      { event: 'delta', data: { text: '先沖水' } },
      { event: 'done', data: { refused: false } },
    ]))
    await useAsk.getState().ask('燙到怎麼辦')
    await useAsk.getState().retry(entries()[0].id)
    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({ question: '燙到怎麼辦', state: 'done', text: '先沖水', error: null })
  })

  it('clears the page', async () => {
    askStream.mockImplementation(scripted([{ event: 'done', data: { refused: false } }]))
    await useAsk.getState().ask('燙到怎麼辦')
    useAsk.getState().clear()
    expect(entries()).toEqual([])
  })
})
