import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

const page = {
  id: 1,
  slug: 'Xk3p9QaZ',
  title: 'Deploy guide',
  content_md: 'body',
  version: 3,
  is_public: false,
  effective_permission: 'write',
}

// Stable references: PageEdit's load effect depends on these.
let loaded = page
const pagesStore = {
  getPage: async () => loaded,
  updatePage: vi.fn(async () => ({ ...page, version: 4 })),
  fetchTree: async () => {},
}
const authStore = { user: { id: 1, role: 'editor' } }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../components/Editor/Editor', () => ({
  default: React.forwardRef(() => React.createElement('div', { 'data-testid': 'editor' })),
}))
vi.mock('../components/Editor/MediaPickerModal', () => ({ default: () => null }))
vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    post: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}))

import PageEdit from './PageEdit'

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={[`/page/${page.slug}/edit`]}>
      <Routes>
        <Route path="/page/:slug/edit" element={<PageEdit />} />
        <Route path="/page/:slug" element={<div>viewing</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function renderWithTitle(title) {
  renderEditor()
  fireEvent.change(await screen.findByPlaceholderText('Page title'), { target: { value: title } })
}

describe('PageEdit toolbar', () => {
  it('keeps save, cancel and the save state together at the top of the editor', async () => {
    renderEditor()
    const toolbar = await screen.findByRole('toolbar')
    expect(within(toolbar).getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(toolbar).toHaveTextContent('No changes yet')

    fireEvent.change(screen.getByDisplayValue('Deploy guide'), { target: { value: 'Deploy guide v2' } })

    expect(toolbar).toHaveTextContent('Unsaved changes')
  })
})

describe('PageEdit on a built-in guide page', () => {
  it('sends the reader back to the page', async () => {
    loaded = { ...page, is_guide: true }
    try {
      renderEditor()
      expect(await screen.findByText('viewing')).toBeInTheDocument()
    } finally {
      loaded = page
    }
  })
})

describe('PageEdit blank title', () => {
  beforeEach(() => {
    pagesStore.updatePage.mockClear()
  })

  it('disables Save while the title is blank', async () => {
    await renderWithTitle('   ')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('does not save a blank title through the keyboard shortcut', async () => {
    await renderWithTitle('   ')
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(pagesStore.updatePage).not.toHaveBeenCalled()
  })
})

describe('PageEdit leaving for the page view', () => {
  function ViewingWithState() {
    const { state } = useLocation()
    return <div>viewing {JSON.stringify(state)}</div>
  }

  function renderWithView() {
    return render(
      <MemoryRouter initialEntries={[`/page/${page.slug}/edit`]}>
        <Routes>
          <Route path="/page/:slug/edit" element={<PageEdit />} />
          <Route path="/page/:slug" element={<ViewingWithState />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('saves and opens the page at the reading position so the viewer can confirm the save', async () => {
    renderWithView()
    fireEvent.change(await screen.findByDisplayValue('Deploy guide'), { target: { value: 'Deploy guide v2' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

    expect(await screen.findByText(/^viewing \{"scrollRatio":0,"saved":true,"handoff":\d+\}$/)).toBeInTheDocument()
  })

  it('cancels back to the reading position without claiming a save', async () => {
    renderWithView()
    await screen.findByDisplayValue('Deploy guide')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    })

    expect(await screen.findByText(/^viewing \{"scrollRatio":0,"handoff":\d+\}$/)).toBeInTheDocument()
  })
})
