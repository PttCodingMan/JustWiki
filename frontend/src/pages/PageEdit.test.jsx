import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const page = {
  slug: 'aZ3kQ9xB',
  title: 'Runbook',
  content_md: 'body',
  version: 3,
  page_type: 'document',
  effective_permission: 'write',
}

// Stable references: PageEdit lists store functions in effect deps.
const pagesStore = {
  getPage: async () => page,
  updatePage: vi.fn(async () => ({ ...page, version: 4 })),
  fetchTree: async () => {},
}
const authStore = { user: { id: 1, role: 'admin' } }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../components/Editor/Editor', () => ({ default: () => null }))
vi.mock('../components/Editor/MediaPickerModal', () => ({ default: () => null }))
vi.mock('../components/DrawioModal', () => ({ default: () => null }))
vi.mock('../api/client', () => ({ default: { get: vi.fn(async () => ({ data: {} })) } }))

import PageEdit from './PageEdit'

async function renderWithTitle(title) {
  render(
    <MemoryRouter initialEntries={[`/page/${page.slug}/edit`]}>
      <Routes>
        <Route path="/page/:slug/edit" element={<PageEdit />} />
        <Route path="/page/:slug" element={<div>viewing</div>} />
      </Routes>
    </MemoryRouter>,
  )
  fireEvent.change(await screen.findByPlaceholderText('Page title'), { target: { value: title } })
}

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
