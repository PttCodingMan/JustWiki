import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

let authStore = { user: null }
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('./PageView', () => ({ default: () => <div>full page view</div> }))
// The public viewer renders its `notFound` fallback when the anonymous fetch
// fails; here it renders it unconditionally so the redirect can be checked.
vi.mock('./PublicPageView', () => ({
  default: ({ notFound }) => (
    <>
      <div>public page view</div>
      {notFound}
    </>
  ),
}))

import PageOrPublicView from './PageOrPublicView'

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/page/:slug" element={<PageOrPublicView />} />
        <Route path="/login" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authStore = { user: null }
})

describe('PageOrPublicView', () => {
  it('shows the full page view to signed-in users', () => {
    authStore = { user: { id: 1, role: 'editor' } }
    renderAt('/page/abc123')
    expect(screen.getByText('full page view')).toBeInTheDocument()
    expect(screen.queryByText('public page view')).not.toBeInTheDocument()
  })

  it('falls back to the public viewer for anonymous visitors, bouncing to login when not found', () => {
    renderAt('/page/abc123')
    expect(screen.getByTestId('where')).toHaveTextContent('/login?redirect=%2Fpage%2Fabc123')
  })
})
