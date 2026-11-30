import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import SearchModal from './SearchModal'
import api from '../../api/client'
import useSearch from '../../store/useSearch'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn() },
}))

const results = [
  { id: 1, slug: 'aaa', title: 'Alpha', snippet: 'the <mark>alpha</mark> <img src=x onerror="alert(1)"><script>bad()</script>' },
  { id: 2, slug: 'bbb', title: 'Beta', snippet: null },
  { id: 3, slug: 'ccc', title: 'Gamma', snippet: 'g' },
]

function Location() {
  return <div data-testid="loc">{useLocation().pathname}</div>
}

function renderModal(props = {}) {
  const onClose = vi.fn()
  const utils = render(
    <MemoryRouter initialEntries={['/start']}>
      <SearchModal isOpen onClose={onClose} {...props} />
      <Location />
    </MemoryRouter>,
  )
  return { ...utils, onClose }
}

const input = () => screen.getByRole('textbox', { name: 'Search pages...' })
const resultButtons = () => screen.getByRole('dialog').querySelectorAll('button')

async function searchFor(q) {
  fireEvent.change(input(), { target: { value: q } })
  await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument())
}

describe('SearchModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSearch.setState({ results: [], loading: false, query: '' })
    api.get.mockResolvedValue({ data: { results, total: 3 } })
  })

  it('renders nothing when closed', () => {
    const { container } = render(
      <MemoryRouter>
        <SearchModal isOpen={false} onClose={() => {}} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('focuses the input after opening', async () => {
    renderModal()
    await waitFor(() => expect(document.activeElement).toBe(input()))
  })

  it('debounces and trims the query before searching', async () => {
    renderModal()
    fireEvent.change(input(), { target: { value: 'al' } })
    fireEvent.change(input(), { target: { value: ' alpha ' } })
    expect(api.get).not.toHaveBeenCalled()
    await searchFor(' alpha ')
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(api.get).toHaveBeenCalledWith('/search', { params: { q: 'alpha', page: 1, per_page: 20 } })
  })

  it('sanitises snippets down to <mark> only', async () => {
    renderModal()
    await searchFor('alpha')
    const snippet = screen.getByText('Alpha').nextElementSibling
    expect(snippet.querySelector('mark')).toHaveTextContent('alpha')
    expect(snippet.querySelector('img')).toBeNull()
    expect(snippet.querySelector('script')).toBeNull()
    expect(snippet.innerHTML).not.toContain('onerror')
  })

  it('clears results when the query is emptied', async () => {
    renderModal()
    await searchFor('alpha')
    fireEvent.change(input(), { target: { value: '   ' } })
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull())
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('shows a no-results state with the query', async () => {
    api.get.mockResolvedValue({ data: { results: [], total: 0 } })
    renderModal()
    fireEvent.change(input(), { target: { value: 'zzz' } })
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(await screen.findByText('No results found')).toBeInTheDocument()
    expect(screen.getByText('“zzz”')).toBeInTheDocument()
  })

  it('shows the loading spinner and dims stale results while searching', () => {
    useSearch.setState({ loading: true, results })
    renderModal()
    expect(screen.getByText('Searching...')).toBeInTheDocument()
    expect(resultButtons()[0]).toHaveClass('opacity-60')
  })

  it('moves the selection with arrow keys and opens with Enter', async () => {
    const { onClose } = renderModal()
    await searchFor('a')
    expect(resultButtons()[0]).toHaveClass('bg-primary-soft')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' }) // clamped
    expect(resultButtons()[2]).toHaveClass('bg-primary-soft')
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(resultButtons()[1]).toHaveClass('bg-primary-soft')
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(screen.getByTestId('loc')).toHaveTextContent('/page/bbb')
    expect(onClose).toHaveBeenCalled()
  })

  it('clamps ArrowUp at the first result', async () => {
    renderModal()
    await searchFor('a')
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(resultButtons()[0]).toHaveClass('bg-primary-soft')
  })

  it('ignores Enter with no results and keystrokes during IME composition', () => {
    const { onClose } = renderModal()
    fireEvent.keyDown(input(), { key: 'Enter' })
    fireEvent.keyDown(input(), { key: 'Escape', keyCode: 229 })
    fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('loc')).toHaveTextContent('/start')
  })

  it('closes on Escape and on backdrop click, not on dialog click', () => {
    const { onClose } = renderModal()
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('dialog').parentElement)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('navigates on result click and follows the mouse for selection', async () => {
    const { onClose } = renderModal()
    await searchFor('a')
    fireEvent.mouseMove(resultButtons()[2])
    expect(resultButtons()[2]).toHaveClass('bg-primary-soft')
    fireEvent.mouseMove(resultButtons()[2])
    fireEvent.click(screen.getByText('Gamma'))
    expect(screen.getByTestId('loc')).toHaveTextContent('/page/ccc')
    expect(onClose).toHaveBeenCalled()
  })

  it('resets the query each time it reopens', async () => {
    const onClose = vi.fn()
    const ui = (isOpen) => (
      <MemoryRouter>
        <SearchModal isOpen={isOpen} onClose={onClose} />
      </MemoryRouter>
    )
    const { rerender } = render(ui(true))
    await searchFor('alpha')
    rerender(ui(false))
    rerender(ui(true))
    expect(input()).toHaveValue('')
    expect(screen.queryByText('Alpha')).toBeNull()
  })

  it('reopens without updating the store during render', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Another subscriber to the search store, like the SearchResults page
    // rendered behind the modal in Layout.
    function OtherSubscriber() {
      useSearch((st) => st.results)
      return null
    }
    const ui = (isOpen) => (
      <MemoryRouter>
        <OtherSubscriber />
        <SearchModal isOpen={isOpen} onClose={() => {}} />
      </MemoryRouter>
    )
    const { rerender } = render(ui(false))
    rerender(ui(true))
    await searchFor('alpha')
    rerender(ui(false))
    rerender(ui(true))
    expect(screen.queryByText('Alpha')).toBeNull()
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/Cannot update a component/)
    errors.mockRestore()
  })

  it('drops a search still waiting out its debounce when closed', () => {
    vi.useFakeTimers()
    try {
      const ui = (isOpen) => (
        <MemoryRouter>
          <SearchModal isOpen={isOpen} onClose={() => {}} />
        </MemoryRouter>
      )
      const { rerender } = render(ui(true))
      fireEvent.change(input(), { target: { value: 'alpha' } })
      rerender(ui(false))
      vi.advanceTimersByTime(1000)
      expect(api.get).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
