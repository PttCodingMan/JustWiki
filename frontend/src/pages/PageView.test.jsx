import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useParams, useLocation } from 'react-router-dom'

// Capture the page object that the store hands back so each test can
// override it (slug, content_md, permissions, etc.) via `currentPage`.
let currentPage = null

// Mock store hooks must return stable function references; PageView's load
// effect lists them in its dep array, so a fresh identity per render would
// retrigger the effect indefinitely (resetting `loading` back to true).
const pagesStore = {
  getPage: async () => currentPage,
  deletePage: async () => {},
  fetchTree: async () => {},
  createPage: async (data) => (await api.post('/pages', data)).data,
}
const tagsStore = {
  pageTags: [],
  fetchPageTags: async () => {},
  addTag: async () => {},
  removeTag: async () => {},
}
const bookmarksStore = {
  checkBookmark: async () => false,
  addBookmark: async () => {},
  removeBookmark: async () => {},
  fetchBookmarks: async () => {},
}
const authStore = { user: { id: 1, role: 'admin' } }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useTags', () => ({ default: () => tagsStore }))
vi.mock('../store/useBookmarks', () => ({ default: () => bookmarksStore }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))

const perms = vi.hoisted(() => ({ editable: true }))
const viewer = vi.hoisted(() => ({ props: null }))

vi.mock('../store/usePermissions', () => ({
  default: (selector) => (selector ? selector({ seed: () => {} }) : { seed: () => {} }),
  canEdit: () => perms.editable,
  canManageAcl: () => true,
}))

vi.mock('../components/Viewer/MarkdownViewer', () => ({
  default: (props) => {
    viewer.props = props
    return React.createElement('div', { 'data-testid': 'md-viewer' }, props.content)
  },
}))

vi.mock('../components/Viewer/TableOfContents', () => ({
  default: () => React.createElement('div', { 'data-testid': 'toc' }),
}))

vi.mock('../components/Comments', () => ({
  default: () => React.createElement('div', { 'data-testid': 'comments' }),
}))

vi.mock('../components/ConfirmDialog', () => ({
  default: ({ open, title, description }) => (open
    ? React.createElement('div', { role: 'dialog', 'aria-label': title }, description)
    : null),
}))

vi.mock('../components/AclManager', () => ({
  default: () => null,
}))

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(async (url) => {
      if (url.endsWith('/backlinks')) return { data: [] }
      if (url.endsWith('/watch')) return { data: { watching: false, watcher_count: 0 } }
      return { data: {} }
    }),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}))

// 下載編輯器的檔案是網路邊界；測試只確認何時開始下載
vi.mock('../lib/editorEntry', async (importOriginal) => ({
  ...(await importOriginal()),
  loadPageEdit: vi.fn(() => new Promise(() => {})),
}))

import api from '../api/client'
import PageView from './PageView'
import useComments from '../store/useComments'
import { handOffPage, handOffShownPage, receivePage } from '../lib/pageHandoff'
import KeyboardShortcuts from '../hooks/useKeyboard'
import * as editorEntry from '../lib/editorEntry'

function renderAt(slug) {
  return render(
    <MemoryRouter initialEntries={[`/page/${slug}`]}>
      <Routes>
        <Route path="/page/:slug" element={<PageView />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function openMenu() {
  // Two More-actions buttons are rendered (mobile + desktop dock); both
  // open menus that share state, so clicking either is sufficient.
  const buttons = await screen.findAllByTitle('More actions')
  fireEvent.click(buttons[0])
}

describe('PageView — Copy Markdown / Download .md', () => {
  beforeEach(() => {
    currentPage = {
      id: 1,
      slug: 'hello',
      title: 'Hello',
      content_md: '# Hello\n\nworld',
      view_count: 0,
      updated_at: '2026-04-01T00:00:00Z',
      author_name: 'Alice',
      version: 1,
      is_public: false,
      effective_permission: 'admin',
    }
  })

  it('writes page content_md to the clipboard and shows toast', async () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })

    renderAt('hello')
    await openMenu()

    const copyBtn = (await screen.findAllByText('Copy Markdown'))[0]
    fireEvent.click(copyBtn)

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('# Hello\n\nworld'))
    expect(await screen.findByText('Markdown copied')).toBeInTheDocument()
  })

  it('strips raw <br /> tags when copying (Milkdown paste artifacts)', async () => {
    currentPage = {
      ...currentPage,
      content_md: 'Line 1<br />\nLine 2<br>Line 3',
    }
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })

    renderAt('hello')
    await openMenu()
    fireEvent.click((await screen.findAllByText('Copy Markdown'))[0])

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('Line 1  \nLine 2  \nLine 3'),
    )
  })

  it('shows a fallback toast when clipboard write rejects', async () => {
    const writeText = vi.fn(async () => { throw new Error('not allowed') })
    Object.assign(navigator, { clipboard: { writeText } })

    renderAt('hello')
    await openMenu()

    fireEvent.click((await screen.findAllByText('Copy Markdown'))[0])

    expect(
      await screen.findByText(/Copy failed — clipboard requires HTTPS or localhost/),
    ).toBeInTheDocument()
  })

  it('triggers a Blob download named {slug}.md with the page markdown', async () => {
    const createObjectURL = vi.fn(() => 'blob:fake-url')
    const revokeObjectURL = vi.fn()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL

    // Capture the dynamically-created <a> so we can assert on its attributes
    // and confirm `.click()` was actually invoked.
    let createdAnchor = null
    const realCreate = document.createElement.bind(document)
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = realCreate(tag)
      if (tag === 'a') {
        createdAnchor = el
        el.click = vi.fn()
      }
      return el
    })

    renderAt('hello')
    await openMenu()

    fireEvent.click((await screen.findAllByText('Download .md'))[0])

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1))
    const blob = createObjectURL.mock.calls[0][0]
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('text/markdown;charset=utf-8')
    // jsdom's Blob doesn't expose .text(); read via FileReader.
    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })
    expect(text).toBe('# Hello\n\nworld')

    expect(createdAnchor).not.toBeNull()
    expect(createdAnchor.getAttribute('download')).toBe('hello.md')
    expect(createdAnchor.getAttribute('href')).toBe('blob:fake-url')
    expect(createdAnchor.click).toHaveBeenCalledTimes(1)
    // revoke is deferred via setTimeout(..., 0) to avoid cancelling the
    // download in browsers that start it asynchronously.
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-url'))

    createSpy.mockRestore()
  })

  it('preserves CJK slug in the download filename', async () => {
    currentPage = { ...currentPage, slug: '你好', content_md: 'CJK body' }

    URL.createObjectURL = vi.fn(() => 'blob:cjk')
    URL.revokeObjectURL = vi.fn()

    let createdAnchor = null
    const realCreate = document.createElement.bind(document)
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = realCreate(tag)
      if (tag === 'a') {
        createdAnchor = el
        el.click = vi.fn()
      }
      return el
    })

    renderAt('你好')
    await openMenu()
    fireEvent.click((await screen.findAllByText('Download .md'))[0])

    await waitFor(() => expect(createdAnchor?.getAttribute('download')).toBe('你好.md'))

    createSpy.mockRestore()
  })
})

describe('PageView — breadcrumb', () => {
  beforeEach(() => {
    currentPage = {
      id: 1,
      slug: 'Xk3p9QaZ',
      title: 'Deploy guide',
      content_md: 'body',
      view_count: 0,
      updated_at: '2026-04-01T00:00:00Z',
      author_name: 'Alice',
      version: 1,
      is_public: false,
      effective_permission: 'admin',
    }
  })

  it('does not show the page\'s random slug to readers', async () => {
    renderAt('Xk3p9QaZ')
    expect(await screen.findByRole('heading', { level: 1, name: 'Deploy guide' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).not.toHaveTextContent('Xk3p9QaZ')
  })
})

describe('PageView — delete', () => {
  beforeEach(() => {
    currentPage = {
      id: 7,
      slug: 'guide',
      title: 'Guide',
      content_md: 'body',
      view_count: 0,
      updated_at: '2026-04-01T00:00:00Z',
      author_name: 'Alice',
      version: 1,
      is_public: false,
      effective_permission: 'admin',
    }
  })

  afterEach(() => {
    delete pagesStore.tree
  })

  async function openDeleteConfirm() {
    await openMenu()
    fireEvent.click((await screen.findAllByText('Delete'))[0])
    return screen.findByRole('dialog', { name: 'Delete this page?' })
  }

  it('warns how many subpages go to the trash with the page', async () => {
    pagesStore.tree = [
      { id: 7, slug: 'guide', children: [
        { id: 8, slug: 'one', children: [{ id: 9, slug: 'deep', children: [] }] },
        { id: 10, slug: 'two', children: [] },
      ] },
    ]
    renderAt('guide')
    const dialog = await openDeleteConfirm()
    expect(dialog).toHaveTextContent('Its 3 subpages will move to the trash with it.')
  })

  it('does not mention subpages for a page without any', async () => {
    pagesStore.tree = [{ id: 7, slug: 'guide', children: [] }]
    renderAt('guide')
    const dialog = await openDeleteConfirm()
    expect(dialog).not.toHaveTextContent('subpage')
  })
})

describe('PageView — inline comments', () => {
  const anchor = { quote: 'world', prefix: '', suffix: '' }

  beforeEach(() => {
    perms.editable = true
    currentPage = {
      id: 1, slug: 'hello', title: 'Hello', content_md: '# Hello\n\nworld', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', author_name: 'Alice', version: 1, is_public: false,
      effective_permission: 'admin',
    }
    useComments.setState(useComments.getInitialState())
    useComments.setState({
      load: async () => {},
      comments: [
        { id: 1, parent_id: null, anchor, resolved_at: null },
        { id: 2, parent_id: null, anchor, resolved_at: '2026-04-02T00:00:00Z' },
        { id: 3, parent_id: 1, anchor: null, resolved_at: null },
        { id: 4, parent_id: null, anchor: null, resolved_at: null },
      ],
    })
  })

  it('marks only open inline threads in the page body', async () => {
    renderAt('hello')
    await screen.findByTestId('md-viewer')
    expect(viewer.props.annotations).toEqual([{ id: 1, anchor }])
  })

  it('opens a thread when its marked passage is clicked', async () => {
    renderAt('hello')
    await screen.findByTestId('md-viewer')
    viewer.props.onAnnotationClick(1)
    expect(useComments.getState().focusRequest).toEqual({ id: 1, target: 'thread' })
  })

  it('lets writers comment on a selection', async () => {
    renderAt('hello')
    await screen.findByTestId('md-viewer')
    expect(viewer.props.onQuoteSelect).toEqual(expect.any(Function))
  })

  it('does not offer selection comments to readers who cannot write', async () => {
    perms.editable = false
    renderAt('hello')
    await screen.findByTestId('md-viewer')
    expect(viewer.props.onQuoteSelect).toBeUndefined()
  })
})

describe('PageView — who is editing', () => {
  beforeEach(() => {
    api.get.mockClear()
    currentPage = {
      id: 1, slug: 'hello', title: 'Hello', content_md: 'x', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', author_name: 'Alice', version: 1,
      is_public: false, effective_permission: 'admin',
    }
  })

  it('names the people editing the page', async () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/pages/hello/editors') {
        return { data: { editors: [{ id: 2, username: 'bob', display_name: 'Bob', since: '2026-12-02T03:00:00+00:00' }] } }
      }
      if (url.endsWith('/backlinks')) return { data: [] }
      if (url.endsWith('/watch')) return { data: { watching: false, watcher_count: 0 } }
      return { data: {} }
    })
    renderAt('hello')
    expect(await screen.findByText('Bob is editing')).toBeInTheDocument()
  })

  it('does not ask for guests', async () => {
    const realUser = authStore.user
    authStore.user = { id: 0, role: 'viewer', anonymous: true }
    try {
      renderAt('hello')
      await screen.findByText('Hello', { selector: 'h1' })
      expect(api.get).not.toHaveBeenCalledWith('/pages/hello/editors')
    } finally {
      authStore.user = realUser
    }
  })
})

describe('PageView — built-in guide pages', () => {
  beforeEach(() => {
    currentPage = {
      id: 1, slug: 'guide', title: 'Quick Start', content_md: 'shipped words', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', author_name: 'Alice', version: 3,
      is_public: false, effective_permission: 'admin', is_guide: true,
    }
  })

  function EditingPage() {
    const { slug } = useParams()
    return <div>editing {slug}</div>
  }

  it('offers no Edit, only a copy in the page menu', async () => {
    renderAt('guide')
    await openMenu()
    expect(screen.getAllByRole('button', { name: 'Copy to a new page' })[0]).toBeInTheDocument()
    expect(screen.queryByTitle('Edit (Ctrl+E)')).toBeNull()
  })

  it('copies the page into a new page and opens the copy in the editor', async () => {
    api.post.mockResolvedValueOnce({ data: { slug: 'cOpy1234' } })
    render(
      <MemoryRouter initialEntries={['/page/guide']}>
        <Routes>
          <Route path="/page/:slug" element={<PageView />} />
          <Route path="/page/:slug/edit" element={<EditingPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await openMenu()
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy to a new page' })[0])

    expect(await screen.findByText('editing cOpy1234')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/pages', { title: 'Quick Start (copy)', content_md: 'shipped words' })
  })

  it('does not offer a copy to readers who cannot create pages', async () => {
    const realUser = authStore.user
    authStore.user = { id: 2, role: 'viewer' }
    try {
      renderAt('guide')
      await openMenu()
      expect(screen.getAllByRole('button', { name: 'Copy Markdown' })[0]).toBeInTheDocument()
      expect(screen.queryAllByRole('button', { name: 'Copy to a new page' })).toHaveLength(0)
    } finally {
      authStore.user = realUser
    }
  })
})

describe('PageView — switching to and from the editor', () => {
  beforeEach(() => {
    currentPage = {
      id: 1, slug: 'hello', title: 'Hello', content_md: 'world', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', author_name: 'Alice', version: 4,
      is_public: false, effective_permission: 'admin',
    }
    perms.editable = true
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  })
  afterEach(() => {
    pagesStore.getPage = async () => currentPage
    vi.unstubAllGlobals()
  })

  function HistoryState() {
    const { state } = useLocation()
    return <output data-testid="history-state">{JSON.stringify(state)}</output>
  }

  function renderFrom(state) {
    return render(
      <MemoryRouter initialEntries={[{ pathname: '/page/hello', state }]}>
        <Routes>
          <Route path="/page/:slug" element={<><PageView /><HistoryState /></>} />
          <Route path="/page/:slug/edit" element={<HistoryState />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('confirms the save and forgets it so a reload does not repeat it', async () => {
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] }, saved: true })

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    // 清 history state 的導覽是 transition，可能比 toast 晚一個 render
    await waitFor(() => expect(screen.getByTestId('history-state')).toHaveTextContent('null'))
  })

  it('says nothing about saving when the editor was left without saving', async () => {
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] } })
    await screen.findByTestId('md-viewer')
    await waitFor(() => expect(screen.getByTestId('history-state')).toHaveTextContent('null'))
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('says nothing about saving on an ordinary visit', async () => {
    renderAt('hello')
    await screen.findByTestId('md-viewer')
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('opens the editor at the reading position', async () => {
    renderFrom(null)
    fireEvent.click((await screen.findAllByTitle('Edit (Ctrl+E)'))[0])
    expect(await screen.findByText(/"scrollAnchor":\{"offset":0,"blocks":\[\]\}/)).toBeInTheDocument()
  })

  it('hands the page it shows to the editor', async () => {
    renderFrom(null)
    fireEvent.click((await screen.findAllByTitle('Edit (Ctrl+E)'))[0])
    const state = JSON.parse((await screen.findByText(/"handoff"/)).textContent)
    expect(receivePage(state.handoff, 'hello').page).toMatchObject({ title: 'Hello', content_md: 'world', version: 4 })
  })

  it('offers the page it shows to the Ctrl+E shortcut', async () => {
    renderFrom(null)
    await screen.findByTestId('md-viewer')
    expect(receivePage(handOffShownPage('hello'), 'hello').page.title).toBe('Hello')
  })

  it('shows the page the editor handed back at once, without a skeleton or fade-in', () => {
    pagesStore.getPage = () => new Promise(() => {})
    const handoff = handOffPage({ page: { ...currentPage, title: 'Saved title', content_md: 'saved body' }, bookmarked: true })
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] }, saved: true, handoff })
    expect(screen.queryByLabelText('Loading...')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Saved title' })).toBeInTheDocument()
    expect(screen.getByTestId('md-viewer')).toHaveTextContent('saved body')
    expect(screen.getAllByRole('button', { name: 'Remove bookmark' })[0]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('article')).not.toHaveClass('animate-enter')
  })

  it('replaces the handed-back page with the server copy once it arrives', async () => {
    const handoff = handOffPage({ page: { ...currentPage, title: 'Saved title' } })
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] }, handoff })
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello' })).toBeInTheDocument()
  })

  it('loads with a skeleton when the handed-over page belongs to another page', () => {
    pagesStore.getPage = () => new Promise(() => {})
    const handoff = handOffPage({ page: { ...currentPage, slug: 'other' } })
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] }, handoff })
    expect(screen.getByLabelText('Loading...')).toHaveAttribute('aria-busy', 'true')
  })

  it('loads with a skeleton when the handed-over page is no longer held', () => {
    pagesStore.getPage = () => new Promise(() => {})
    const stale = handOffPage({ page: { ...currentPage } })
    handOffPage({ page: { ...currentPage } })
    renderFrom({ scrollAnchor: { offset: 0, blocks: [] }, handoff: stale })
    expect(screen.getByLabelText('Loading...')).toHaveAttribute('aria-busy', 'true')
  })
})

// 第一次按編輯時編輯器的檔案還沒下載完：頁面留在原地，編輯按鈕顯示正在開啟
describe('PageView — opening the editor before it has downloaded', () => {
  beforeEach(() => {
    currentPage = {
      id: 1, slug: 'hello', title: 'Hello', content_md: 'world', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', author_name: 'Alice', version: 4,
      is_public: false, effective_permission: 'admin',
    }
    perms.editable = true
    editorEntry.loadPageEdit.mockClear()
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function renderWithDownloadingEditor() {
    let finish
    const Editor = React.lazy(() => new Promise((resolve) => {
      finish = () => resolve({ default: () => <p>editor page</p> })
    }))
    render(
      <MemoryRouter initialEntries={['/page/hello']}>
        <KeyboardShortcuts />
        <React.Suspense fallback={<p>Loading...</p>}>
          <Routes>
            <Route path="/page/:slug" element={<PageView />} />
            <Route path="/page/:slug/edit" element={<Editor />} />
          </Routes>
        </React.Suspense>
      </MemoryRouter>,
    )
    return { finishDownload: () => finish() }
  }

  const editButtons = () => screen.getAllByRole('button', { name: /Edit/ })

  it('marks the Edit button as opening while the editor downloads, and keeps the page', async () => {
    const { finishDownload } = renderWithDownloadingEditor()
    await screen.findByTestId('md-viewer')
    await act(async () => fireEvent.click(editButtons()[0]))
    expect(screen.getByTestId('md-viewer')).toBeInTheDocument()
    for (const button of editButtons()) {
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button).toBeDisabled()
    }
    await act(async () => finishDownload())
    expect(await screen.findByText('editor page')).toBeInTheDocument()
  })

  it('shows the same while Ctrl+E is opening the editor', async () => {
    renderWithDownloadingEditor()
    await screen.findByTestId('md-viewer')
    await act(async () => fireEvent.keyDown(window, { key: 'e', ctrlKey: true }))
    expect(screen.getByTestId('md-viewer')).toBeInTheDocument()
    expect(editButtons()[0]).toHaveAttribute('aria-busy', 'true')
  })

  it('starts downloading the editor as soon as the pointer or focus reaches Edit', async () => {
    renderWithDownloadingEditor()
    await screen.findByTestId('md-viewer')
    fireEvent.pointerEnter(editButtons()[0])
    expect(editorEntry.loadPageEdit).toHaveBeenCalledTimes(1)
    fireEvent.focus(editButtons()[1])
    expect(editorEntry.loadPageEdit).toHaveBeenCalledTimes(2)
  })
})

describe('PageView — pages that cannot be loaded', () => {
  const failWith = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

  beforeEach(() => {
    pagesStore.getPage = async () => {
      if (currentPage instanceof Error) throw currentPage
      return currentPage
    }
  })

  afterEach(() => {
    pagesStore.getPage = async () => currentPage
  })

  function renderWithHome(slug) {
    return render(
      <MemoryRouter initialEntries={[`/page/${slug}`]}>
        <Routes>
          <Route path="/" element={<div data-testid="home" />} />
          <Route path="/page/:slug" element={<PageView />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('says the page was not found and stays on the address instead of going home', async () => {
    currentPage = failWith(404)
    renderWithHome('missing1')

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByTestId('home')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
  })

  it('treats a page the reader may not open the same as a missing one', async () => {
    currentPage = failWith(403)
    renderWithHome('secret12')

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('offers a retry when loading fails for another reason', async () => {
    currentPage = failWith(500)
    renderWithHome('flaky123')

    expect(await screen.findByRole('heading', { name: 'This page could not be loaded' })).toBeInTheDocument()
    currentPage = {
      id: 9, slug: 'flaky123', title: 'Back again', content_md: 'ok', view_count: 0,
      updated_at: '2026-04-01T00:00:00Z', version: 1, is_public: false, effective_permission: 'admin',
    }
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('heading', { name: 'Back again' })).toBeInTheDocument()
  })
})
