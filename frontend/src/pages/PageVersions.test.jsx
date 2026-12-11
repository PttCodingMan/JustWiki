import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

import api from '../api/client'
import PageVersions from './PageVersions'

const SLUG = 'Xk3p9QaZ'

function version(num, overrides = {}) {
  return {
    version_num: num,
    title: `Title v${num}`,
    username: 'alice',
    display_name: 'Alice',
    edited_at: '2026-11-20T10:00:00',
    ...overrides,
  }
}

let diffs = {}
function serve({ versions = [], page_version = 5, is_guide = false, fail = false, page_title = 'Deploy guide' } = {}) {
  api.get.mockImplementation((url, opts) => {
    if (url === `/pages/${SLUG}/versions`) {
      return fail ? Promise.reject(new Error('nope')) : Promise.resolve({ data: { versions, page_version, is_guide, page_title } })
    }
    if (url === `/pages/${SLUG}/diff`) {
      const { v1, v2 } = opts.params
      if (diffs[`${v1}-${v2}`] === 'too large') return Promise.reject({ response: { status: 413 } })
      const [oldText, newText] = diffs[`${v1}-${v2}`] || ['', '']
      return Promise.resolve({
        data: { v1: { num: v1, content_md: oldText }, v2: { num: v2, content_md: newText } },
      })
    }
    return Promise.reject(new Error(`unexpected ${url}`))
  })
}

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderVersions() {
  return render(
    <MemoryRouter initialEntries={[`/page/${SLUG}/versions`]}>
      <Routes>
        <Route path="/page/:slug/versions" element={<PageVersions />} />
        <Route path="/page/:slug" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

function versionCard(num) {
  return screen.getByText(`v${num}`).closest('.cursor-pointer')
}

function diffLine(text) {
  return screen.getAllByText(text).map((el) => el.className)
}

beforeEach(() => {
  diffs = {}
  api.get.mockReset()
  api.post.mockReset()
})

afterEach(() => {
  // 先卸載再還原 mock：Testing Library 自己的卸載排在這個 afterEach 之後，中間元件若還在跑
  // effect（例如版本載入後才去取 diff），會呼叫到已還原、回傳 undefined 的 api.get
  cleanup()
  vi.restoreAllMocks()
})

describe('PageVersions', () => {
  it('shows a loading state and then the empty history message', async () => {
    serve({ versions: [] })
    renderVersions()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(await screen.findByText('No version history yet')).toBeInTheDocument()
  })

  it('treats a failed load as an empty history', async () => {
    serve({ fail: true })
    renderVersions()
    expect(await screen.findByText('No version history yet')).toBeInTheDocument()
  })

  it('lists versions with their author and title', async () => {
    serve({
      versions: [version(2), version(1, { username: null, display_name: null, title: 'First' })],
    })
    renderVersions()
    expect(await screen.findByText('Versions (2)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Alice' })).toHaveAttribute('href', '/u/alice')
    expect(within(versionCard(1)).getByText(/unknown/)).toBeInTheDocument()
    expect(within(versionCard(1)).getByText('First')).toBeInTheDocument()
  })

  it('says when two versions are too large to compare', async () => {
    diffs['2-3'] = 'too large'
    serve({ versions: [version(3), version(2)] })
    renderVersions()
    expect(await screen.findByText('These versions are too large to compare.')).toBeInTheDocument()
  })

  it('compares the two newest versions by default', async () => {
    diffs['2-3'] = ['keep\nold line\ngone\ntail', 'keep\nnew line\ntail\nextra']
    serve({ versions: [version(3), version(1), version(2)] })
    renderVersions()

    expect(await screen.findByText('Version 2 (old)')).toBeInTheDocument()
    expect(screen.getByText('Version 3 (new)')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith(`/pages/${SLUG}/diff`, { params: { v1: 2, v2: 3 } })

    expect(diffLine('keep')).toHaveLength(2)
    expect(diffLine('old line')[0]).toMatch(/yellow/)
    expect(diffLine('new line')[0]).toMatch(/yellow/)
    expect(diffLine('gone')[0]).toMatch(/red/)
    expect(diffLine('extra')[0]).toMatch(/green/)
  })

  it('marks inserted and dropped lines in the middle of a page', async () => {
    diffs['1-2'] = ['a\nb\nc', 'a\nnew\nb\nc']
    diffs['2-3'] = ['a\nnew\nb\nc', 'a\nc']
    serve({ versions: [version(3), version(2), version(1)] })
    renderVersions()

    await screen.findByText('Version 2 (old)')
    expect(diffLine('new')[0]).toMatch(/bg-red/)
    expect(diffLine('b')[0]).toMatch(/bg-red/)

    // Deselect v3, then pick v1: compares v1 → v2.
    fireEvent.click(versionCard(3))
    await waitFor(() => expect(screen.getByText('Select two versions to compare')).toBeInTheDocument())
    fireEvent.click(versionCard(1))
    expect(await screen.findByText('Version 1 (old)')).toBeInTheDocument()
    expect(diffLine('new')[0]).toMatch(/bg-green/)
  })

  it('cycles the selection when a third version is clicked', async () => {
    diffs['1-3'] = ['same\ntrimmed one\ntrimmed two', 'same']
    serve({ versions: [version(3), version(2), version(1)] })
    renderVersions()
    await screen.findByText('Version 2 (old)')

    fireEvent.click(versionCard(1))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith(`/pages/${SLUG}/diff`, { params: { v1: 1, v2: 3 } }),
    )
    expect(await screen.findByText('Version 1 (old)')).toBeInTheDocument()
    expect(diffLine('trimmed one')[0]).toMatch(/bg-red/)
    expect(diffLine('trimmed two')[0]).toMatch(/bg-red/)

    // Deselect the first slot (v3), then fill it again with v2.
    fireEvent.click(versionCard(3))
    expect(await screen.findByText('Select two versions to compare')).toBeInTheDocument()
    fireEvent.click(versionCard(2))
    await waitFor(() =>
      expect(api.get).toHaveBeenLastCalledWith(`/pages/${SLUG}/diff`, { params: { v1: 1, v2: 2 } }),
    )
  })

  it('offers no revert on a built-in guide page', async () => {
    serve({ versions: [version(2), version(1)], is_guide: true })
    renderVersions()
    expect(await screen.findByText('Versions (2)')).toBeInTheDocument()
    expect(screen.queryByText('Revert')).toBeNull()
  })

  it('does not diff when only one version exists', async () => {
    serve({ versions: [version(1)] })
    renderVersions()
    expect(await screen.findByText('Select two versions to compare')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('reverts pinned to the loaded page version and returns to the page', async () => {
    serve({ versions: [version(2), version(1)], page_version: 7 })
    api.post.mockResolvedValue({ data: {} })
    renderVersions()
    await screen.findByText('Versions (2)')

    fireEvent.click(within(versionCard(1)).getByRole('button', { name: 'Revert' }))
    expect(screen.getByText('Revert to v1?')).toBeInTheDocument()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revert' }))

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/page/${SLUG}`))
    expect(api.post).toHaveBeenCalledWith(`/pages/${SLUG}/revert/1`, { base_version: 7 })
  })

  it('can back out of the revert dialog', async () => {
    serve({ versions: [version(2), version(1)] })
    renderVersions()
    await screen.findByText('Versions (2)')
    fireEvent.click(within(versionCard(2)).getByRole('button', { name: 'Revert' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Revert to v2?')).not.toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('alerts with the server reason when a revert fails', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
    serve({ versions: [version(2), version(1)] })
    api.post.mockRejectedValueOnce({ response: { data: { detail: 'base_version_stale' } } })
    api.post.mockRejectedValueOnce(new Error('network'))
    renderVersions()
    await screen.findByText('Versions (2)')

    fireEvent.click(within(versionCard(1)).getByRole('button', { name: 'Revert' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revert' }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('base_version_stale'))

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Revert' }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Revert failed'))
    expect(screen.getByText('Revert to v1?')).toBeInTheDocument()
  })

  it('navigates back to the page from the header', async () => {
    serve({ versions: [] })
    renderVersions()
    fireEvent.click(await screen.findByRole('link', { name: 'Deploy guide' }))
    expect(screen.getByTestId('where')).toHaveTextContent(`/page/${SLUG}`)
  })
})

describe('PageVersions heading', () => {
  it('names the page whose history this is, with one way back to it', async () => {
    serve({ versions: [version(2), version(1)], page_title: 'Deploy guide' })
    renderVersions()
    const link = await screen.findByRole('link', { name: 'Deploy guide' })
    expect(link).toHaveAttribute('href', `/page/${SLUG}`)
    expect(screen.queryByRole('link', { name: 'Back to page' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '←' })).not.toBeInTheDocument()
  })
})
