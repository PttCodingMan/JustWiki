// 編輯器拆成另一個檔案，第一次按編輯時得先下載。下載期間要留著原本的頁面，
// 不能整頁換成「載入中」。這裡讓編輯頁的檔案一直下載不完，直到測試放行。
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, useNavigate, useParams } from 'react-router-dom'

const h = vi.hoisted(() => {
  let finish
  const editorLoaded = new Promise((resolve) => { finish = resolve })
  return { editorLoaded, finishLoadingEditor: () => finish() }
})

const auth = { user: { id: 1, role: 'editor' }, loading: false, checkAuth: vi.fn() }
const settings = { loaded: true, home_page_slug: '', welcome_page_slugs: {}, site_name: 'Team Wiki', fetch: vi.fn() }
vi.mock('./store/useAuth', () => ({ default: (sel) => (sel ? sel(auth) : auth) }))
vi.mock('./store/useTheme', () => ({ default: (sel) => (sel ? sel({ init: vi.fn() }) : { init: vi.fn() }) }))
vi.mock('./store/useSettings', () => ({ default: (sel) => (sel ? sel(settings) : settings) }))
vi.mock('./components/Layout/Layout', () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('./pages/PageOrPublicView', () => ({
  default: function ViewStub() {
    const { slug } = useParams()
    const navigate = useNavigate()
    return <button type="button" onClick={() => navigate(`/page/${slug}/edit`)}>view page</button>
  },
}))
vi.mock('./pages/PageEdit', async () => {
  await h.editorLoaded
  return { default: () => <p>editor page</p> }
})

import App from './App'

describe('opening the editor for the first time', () => {
  it('keeps the page on screen while the editor is still downloading', async () => {
    render(
      <MemoryRouter initialEntries={['/page/abc']}>
        <App />
      </MemoryRouter>,
    )

    await act(async () => fireEvent.click(screen.getByText('view page')))
    expect(screen.getByText('view page')).toBeInTheDocument()
    expect(screen.queryByText('Loading...')).toBeNull()

    await act(async () => h.finishLoadingEditor())
    expect(await screen.findByText('editor page')).toBeInTheDocument()
    expect(screen.queryByText('view page')).toBeNull()
  })
})
