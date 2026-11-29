import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const page = {
  id: 1,
  slug: 'Xk3p9QaZ',
  title: 'Deploy guide',
  content_md: 'body',
  version: 3,
  page_type: 'document',
  is_public: false,
  effective_permission: 'write',
}

// Stable references: PageEdit's load effect depends on these.
const pagesStore = {
  getPage: async () => page,
  updatePage: async () => page,
  fetchTree: async () => {},
}
const authStore = { user: { id: 1, role: 'editor' } }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../components/Editor/Editor', () => ({
  default: React.forwardRef(() => React.createElement('div', { 'data-testid': 'editor' })),
}))
vi.mock('../components/Editor/MediaPickerModal', () => ({ default: () => null }))
vi.mock('../components/DrawioModal', () => ({ default: () => null }))
vi.mock('../api/client', () => ({
  default: { get: vi.fn(async () => ({ data: {} })), put: vi.fn(async () => ({ data: {} })) },
}))

import PageEdit from './PageEdit'

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={[`/page/${page.slug}/edit`]}>
      <Routes>
        <Route path="/page/:slug/edit" element={<PageEdit />} />
      </Routes>
    </MemoryRouter>,
  )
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
