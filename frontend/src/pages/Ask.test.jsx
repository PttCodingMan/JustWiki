import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }))
vi.mock('../lib/askStream', async () => ({
  ...(await vi.importActual('../lib/askStream')),
  askStream: vi.fn(),
}))

import api from '../api/client'
import { askStream } from '../lib/askStream'
import useAsk from '../store/useAsk'
import Ask from './Ask'

const SOURCES = [
  { n: 2, slug: 'abc12345', title: '燒燙傷急救', heading: '沖', anchor: '沖', url: '/page/abc12345#%E6%B2%96' },
  { n: 5, slug: 'abc12345', title: '燒燙傷急救', heading: '蓋', anchor: '蓋', url: '/page/abc12345#%E8%93%8B' },
]
const ANSWER = [
  { event: 'delta', data: { text: '先沖水 15 分鐘 [2]。' } },
  { event: 'delta', data: { text: '再蓋上紗布 [5]。' } },
  { event: 'sources', data: { cited: true, sources: SOURCES } },
  { event: 'done', data: { refused: false } },
]

function scripted(events) {
  return async function* () {
    for (const e of events) yield e
  }
}

function Where() {
  const { pathname, search, hash } = useLocation()
  return <div data-testid="where">{pathname + search + decodeURIComponent(hash)}</div>
}

async function renderAsk(status = { enabled: true, available: true, start_hint: '' }) {
  api.get.mockResolvedValue({ data: status })
  render(
    <MemoryRouter initialEntries={['/ask']}>
      <Routes>
        <Route path="/ask" element={<Ask />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
  await waitFor(() => expect(useAsk.getState().status.loaded).toBe(true))
}

const input = () => screen.getByRole('textbox', { name: 'Your question' })
async function askQuestion(text) {
  fireEvent.change(input(), { target: { value: text } })
  await act(async () => { fireEvent.keyDown(input(), { key: 'Enter' }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  useAsk.setState(useAsk.getInitialState(), true)
  Element.prototype.scrollIntoView = vi.fn()
})

describe('Ask page', () => {
  it('leaves for the home page when the wiki has no built-in Q&A', async () => {
    await renderAsk({ enabled: false, available: false, start_hint: '' })
    expect(await screen.findByTestId('where')).toHaveTextContent('/')
  })

  it('starts as a blank line to write a question on', async () => {
    await renderAsk()
    expect(screen.getByRole('heading', { level: 1, name: 'Ask this wiki' })).toBeInTheDocument()
    expect(input()).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Clear the page' })).toBeNull()
  })

  it('shows the answer with numbered marks and a note for each cited passage', async () => {
    askStream.mockImplementation(scripted(ANSWER))
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')

    const entry = within(screen.getByRole('article', { name: '小孩燙到怎麼辦' }))
    expect(input()).toHaveValue('')
    const marks = entry.getAllByRole('link').filter((a) => a.closest('sup'))
    expect(marks.map((a) => a.textContent)).toEqual(['1', '2'])

    const notes = within(entry.getByRole('complementary', { name: 'Sources' })).getAllByRole('listitem')
    expect(notes.map((li) => li.textContent)).toEqual(['燒燙傷急救沖', '燒燙傷急救蓋'])
    expect(within(notes[0]).getByRole('link')).toHaveAttribute('href', '/page/abc12345#%E6%B2%96')
    expect(entry.getByText(/Check the pages themselves/)).toBeInTheDocument()

    fireEvent.click(within(notes[1]).getByRole('link'))
    expect(await screen.findByTestId('where')).toHaveTextContent('/page/abc12345#蓋')
  })

  it('moves focus from a mark to its note', async () => {
    askStream.mockImplementation(scripted(ANSWER))
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')
    const entry = within(screen.getByRole('article'))
    fireEvent.click(entry.getAllByRole('link').find((a) => a.textContent === '2'))
    expect(within(entry.getAllByRole('listitem')[1]).getByRole('link')).toHaveFocus()
  })

  it('holds the screen-reader announcement until the answer is whole', async () => {
    let finish
    askStream.mockImplementation(async function* () {
      yield { event: 'delta', data: { text: '先沖水' } }
      await new Promise((resolve) => { finish = resolve })
      yield { event: 'done', data: { refused: false } }
    })
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')

    const live = screen.getByText('先沖水').closest('[aria-live]')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live).toHaveAttribute('aria-busy', 'true')
    await act(async () => { finish() })
    await waitFor(() => expect(live).toHaveAttribute('aria-busy', 'false'))
  })

  it('offers Stop while writing and keeps what was written', async () => {
    askStream.mockImplementation(async function* ({ signal }) {
      yield { event: 'delta', data: { text: '先沖水' } }
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')

    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop' })) })

    expect(await screen.findByText('Stopped.')).toBeInTheDocument()
    expect(screen.getByText('先沖水')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeEnabled()
  })

  it('does not send while an input method is still composing', async () => {
    await renderAsk()
    fireEvent.change(input(), { target: { value: 'ㄒㄧㄠˇ' } })
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })
    expect(askStream).not.toHaveBeenCalled()
  })

  it('points a refused question to search and lists no sources', async () => {
    askStream.mockImplementation(scripted([
      { event: 'delta', data: { text: '資料裡找不到這個問題的答案。' } },
      { event: 'sources', data: { cited: true, sources: [] } },
      { event: 'done', data: { refused: true } },
    ]))
    await renderAsk()
    await askQuestion('股票怎麼買')

    expect(screen.getByText('資料裡找不到這個問題的答案。')).toBeInTheDocument()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.queryByText(/Check the pages themselves/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Search the wiki for this instead' }))
      .toHaveAttribute('href', `/search?q=${encodeURIComponent('股票怎麼買')}`)
  })

  it('lists the passages an uncited answer was given, without numbers to match', async () => {
    askStream.mockImplementation(scripted([
      { event: 'delta', data: { text: '先沖水。' } },
      { event: 'sources', data: { cited: false, sources: SOURCES } },
      { event: 'done', data: { refused: false } },
    ]))
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')
    expect(screen.getByText(/did not say which passages/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').filter((li) => li.closest('aside'))).toHaveLength(2)
  })

  it('says what went wrong and asks again in place', async () => {
    askStream.mockImplementationOnce(scripted([{ event: 'error', data: { code: 'model_timeout' } }]))
    askStream.mockImplementationOnce(scripted(ANSWER))
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')

    expect(screen.getByRole('alert')).toHaveTextContent('The model took too long to answer.')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask again' })) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByRole('complementary', { name: 'Sources' })).toBeInTheDocument()
  })

  it('explains how to start the model service when it is down, and checks again', async () => {
    await renderAsk({ enabled: true, available: false, start_hint: '請重新點兩下「啟動」。' })

    const notice = screen.getByRole('status')
    expect(notice).toHaveTextContent('The model service is not running')
    expect(notice).toHaveTextContent('請重新點兩下「啟動」。')
    expect(notice).toHaveTextContent('Reading and search work as usual.')
    expect(input()).toBeDisabled()

    api.get.mockResolvedValue({ data: { enabled: true, available: true, start_hint: '' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })) })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(input()).toBeEnabled()
  })

  it('falls back to a general hint when the site gave none', async () => {
    await renderAsk({ enabled: true, available: false, start_hint: '' })
    expect(screen.getByRole('status')).toHaveTextContent('Start the model service on this computer.')
  })

  it('clears the page', async () => {
    askStream.mockImplementation(scripted(ANSWER))
    await renderAsk()
    await askQuestion('小孩燙到怎麼辦')
    fireEvent.click(screen.getByRole('button', { name: 'Clear the page' }))
    expect(screen.queryByRole('article')).toBeNull()
    expect(input()).toHaveFocus()
  })
})
