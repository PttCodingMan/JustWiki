import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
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
const tagsStore = { pageTags: [], fetchPageTags: async () => [], addTag: async () => {}, removeTag: async () => {} }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../store/useTags', () => ({ default: () => tagsStore }))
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

function typeTitle(value) {
  const title = screen.getByRole('textbox', { name: 'Title' })
  title.textContent = value
  fireEvent.input(title)
}

async function renderWithTitle(title) {
  renderEditor()
  await screen.findByRole('textbox', { name: 'Title' })
  typeTitle(title)
}

describe('PageEdit save state', () => {
  it('shows whether there are unsaved changes next to the date', async () => {
    renderEditor()
    expect(await screen.findByText('No changes yet')).toBeInTheDocument()

    typeTitle('Deploy guide v2')

    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
  })
})

describe('PageEdit blank title', () => {
  beforeEach(() => {
    pagesStore.updatePage.mockClear()
  })

  it('disables Save while the title is blank', async () => {
    await renderWithTitle('   ')
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled()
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
    await screen.findByRole('textbox', { name: 'Title' })
    typeTitle('Deploy guide v2')
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    })

    expect(await screen.findByText(/^viewing \{"scrollAnchor":\{"offset":0,"blocks":\[\]\},"saved":true,"handoff":\d+\}$/)).toBeInTheDocument()
  })

  it('cancels back to the reading position without claiming a save', async () => {
    renderWithView()
    await screen.findByRole('textbox', { name: 'Title' })
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0])
    })

    expect(await screen.findByText(/^viewing \{"scrollAnchor":\{"offset":0,"blocks":\[\]\},"handoff":\d+\}$/)).toBeInTheDocument()
  })
})

describe('PageEdit publish date', () => {
  beforeEach(() => {
    pagesStore.updatePage.mockClear()
  })

  it('offers no publish date outside a blog', async () => {
    loaded = page
    renderEditor()
    await screen.findByRole('textbox', { name: 'Title' })

    expect(screen.queryByLabelText('Publish date')).toBeNull()
  })

  it('saves a post with the publish date it was given', async () => {
    loaded = { ...page, published_at: null, blog: { slug: 'notes', title: 'Notes', published_at: '2025-03-01 09:00:00' } }
    renderEditor()
    const field = await screen.findByLabelText('Publish date')
    expect(field).toHaveValue('')

    fireEvent.change(field, { target: { value: '2019-05-04T10:00' } })
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    })

    expect(pagesStore.updatePage).toHaveBeenCalledWith(page.slug, expect.objectContaining({
      published_at: new Date('2019-05-04T10:00').toISOString(),
    }))
    loaded = page
  })

  it('leaves the publish date out of a save that did not change it', async () => {
    loaded = { ...page, published_at: '2019-05-04 02:00:00', blog: { slug: 'notes', title: 'Notes', published_at: '2019-05-04 02:00:00' } }
    renderEditor()
    await screen.findByLabelText('Publish date')
    typeTitle('Deploy guide v2')
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    })

    expect(pagesStore.updatePage.mock.calls[0][1]).not.toHaveProperty('published_at')
    loaded = page
  })
})
