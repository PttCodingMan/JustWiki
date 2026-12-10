// Behavioural tests for PageEdit: load/redirect, save + conflict handling,
// drafts and the media picker. The Milkdown editor is replaced
// by a light mock exposing the same imperative handle and callbacks.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { forwardRef, useImperativeHandle, useEffect } from 'react'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

const h = vi.hoisted(() => ({
  pagesStore: null,
  authStore: { user: { id: 1, role: 'editor' } },
  editorApi: null,
  editorProps: null,
  editorMounts: 0,
  // 模擬的編輯器預設一掛上就建好；設成 false 時要按 editor-ready 才算建好
  editorAutoReady: true,
  // PageEdit 的頁首會讀標籤；回傳穩定的函式，載入的 effect 才不會一直重跑
  tagsStore: { pageTags: [], fetchPageTags: async () => [], addTag: async () => {}, removeTag: async () => {} },
}))

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(h.pagesStore) : h.pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => h.authStore }))
vi.mock('../store/useTags', () => ({ default: () => h.tagsStore }))
vi.mock('../components/Editor/Editor', () => ({
  default: forwardRef(function MockEditor(props, ref) {
    useImperativeHandle(ref, () => h.editorApi)
    useEffect(() => {
      h.editorMounts += 1
      if (h.editorAutoReady) props.onReady?.()
      // 和 Milkdown 一樣只在掛上時建立一次
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    useEffect(() => {
      h.editorProps = props
    })
    return (
      <div data-testid="editor" data-default={props.defaultValue} data-delay={String(props.changeDelay)}>
        <button type="button" onClick={() => props.onChange('changed body')}>edit-body</button>
        <button type="button" onClick={() => props.onMediaPickerOpen()}>open-media</button>
        <button type="button" onClick={() => props.onMindmapOpen()}>open-mindmap</button>
        <button type="button" onClick={() => props.onMindmapEdit('7', { content: '# Second\n## B', layout: 'rl' })}>
          click-drawn-mindmap
        </button>
        <button type="button" onClick={() => props.onTabOut()}>tab-out</button>
        <button type="button" onClick={() => props.onReady?.()}>editor-ready</button>
      </div>
    )
  }),
}))
vi.mock('../components/Editor/MediaPickerModal', () => ({
  default: ({ open, onClose, onInsert }) =>
    open ? (
      <div data-testid="media-picker">
        <button type="button" onClick={() => onInsert('![x](/m.png)')}>pick-media</button>
        <button type="button" onClick={onClose}>close-media</button>
      </div>
    ) : null,
}))
vi.mock('../components/MindmapView', () => ({
  default: ({ content, layout }) => <div data-testid="mindmap" data-layout={layout}>{content}</div>,
}))
vi.mock('../components/MindmapLayoutSelect', () => ({
  default: ({ value, onChange }) => (
    <select aria-label="layout" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="lr">lr</option>
      <option value="tb">tb</option>
    </select>
  ),
}))
vi.mock('../lib/drafts', () => ({
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
  clearDraft: vi.fn(),
  saveDraftOnUnload: vi.fn(),
}))
vi.mock('../lib/legacyDrafts', () => ({
  migrateLegacyDrafts: vi.fn(async () => {}),
}))
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import { loadDraft, clearDraft, saveDraft } from '../lib/drafts'
import { migrateLegacyDrafts } from '../lib/legacyDrafts'
import PageEdit from './PageEdit'
import { handOffPage, handOffShownPage, receivePage } from '../lib/pageHandoff'

const SLUG = 'Xk3p9QaZ'
const basePage = {
  id: 1,
  slug: SLUG,
  title: 'Deploy guide',
  content_md: 'body',
  version: 3,
  is_public: false,
  effective_permission: 'write',
}

let confirmMock
beforeEach(() => {
  vi.clearAllMocks()
  h.editorMounts = 0
  h.editorAutoReady = true
  h.editorApi = {
    getMarkdown: vi.fn(() => null),
    insertText: vi.fn(),
    focus: vi.fn(),
    insertMindmap: vi.fn(),
    updateMindmap: vi.fn(),
  }
  h.pagesStore = {
    getPage: vi.fn(async () => ({ ...basePage })),
    updatePage: vi.fn(async () => ({ ...basePage, version: 4 })),
    fetchTree: vi.fn(async () => {}),
  }
  h.authStore = { user: { id: 1, role: 'editor' } }
  api.get.mockResolvedValue({ data: {} })
  api.put.mockResolvedValue({ data: {} })
  api.post.mockResolvedValue({ data: {} })
  api.delete.mockResolvedValue({ data: {} })
  loadDraft.mockResolvedValue(null)
  saveDraft.mockResolvedValue(undefined)
  clearDraft.mockResolvedValue(undefined)
  confirmMock = vi.fn(() => true)
  vi.stubGlobal('confirm', confirmMock)
  window.confirm = confirmMock
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function renderEdit() {
  return render(
    <MemoryRouter initialEntries={[`/page/${SLUG}/edit`]}>
      <Routes>
        <Route path="/page/:slug/edit" element={<PageEdit />} />
        <Route path="/page/:slug" element={<div>viewing page</div>} />
        <Route path="/" element={<div>home page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function ready() {
  renderEdit()
  await screen.findByTestId('editor')
}

// 寬螢幕和窄螢幕各有一組按鈕（CSS 決定顯示哪一組），jsdom 兩組都在
const saveBtn = () => screen.getAllByRole('button', { name: 'Save' })[0]
const cancelBtn = () => screen.getAllByRole('button', { name: 'Cancel' })[0]
const titleBox = () => screen.getByRole('textbox', { name: 'Title' })
function typeTitle(value) {
  const title = titleBox()
  title.textContent = value
  fireEvent.input(title)
}

describe('PageEdit loading', () => {
  it('shows a loading skeleton first', () => {
    h.pagesStore.getPage = vi.fn(() => new Promise(() => {}))
    renderEdit()
    expect(screen.getByLabelText('Loading...')).toHaveAttribute('aria-busy', 'true')
  })

  it('bounces read-only users to the view page', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, effective_permission: 'read' })
    renderEdit()
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
  })

  it('goes home when the page cannot be loaded', async () => {
    h.pagesStore.getPage.mockRejectedValue(new Error('404'))
    renderEdit()
    expect(await screen.findByText('home page')).toBeInTheDocument()
  })

  it('passes the page content and slug to the editor and moves browser drafts to the server', async () => {
    await ready()
    expect(screen.getByTestId('editor')).toHaveAttribute('data-default', 'body')
    // The mock records its props in an effect, which may run after the
    // editor is already in the DOM.
    await waitFor(() => expect(h.editorProps?.pageSlug).toBe(SLUG))
    expect(screen.getByTestId('editor')).toHaveAttribute('data-delay', 'undefined')
    expect(migrateLegacyDrafts).toHaveBeenCalledWith(1)
  })

  it('warns when editing a public page', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, is_public: true })
    await ready()
    expect(screen.getAllByText(/publicly accessible/)[0]).toBeInTheDocument()
  })
})

describe('PageEdit saving', () => {
  it('saves live editor markdown with <br> tags normalized and returns to the page', async () => {
    h.editorApi.getMarkdown.mockReturnValue('line1<br>line2')
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    fireEvent.click(saveBtn())
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
    const [slug, payload] = h.pagesStore.updatePage.mock.calls[0]
    expect(slug).toBe(SLUG)
    expect(payload).toEqual({ title: 'Deploy guide', content_md: 'line1  \nline2', base_version: 3 })
    expect(h.pagesStore.fetchTree).toHaveBeenCalled()
    expect(clearDraft).toHaveBeenCalledWith(SLUG)
  })

  it('falls back to the debounced content when the editor has no markdown', async () => {
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    await screen.findByText('viewing page')
    expect(h.pagesStore.updatePage.mock.calls[0][1].content_md).toBe('changed body')
  })

  it('ignores a background tree refresh failure', async () => {
    h.pagesStore.fetchTree.mockRejectedValue(new Error('x'))
    await ready()
    fireEvent.click(saveBtn())
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
  })

  it('shows "Saving…" and ignores repeated saves while in flight', async () => {
    let resolve
    h.pagesStore.updatePage.mockReturnValue(new Promise((r) => { resolve = r }))
    await ready()
    fireEvent.click(saveBtn())
    expect(screen.getByText('Saving…')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(h.pagesStore.updatePage).toHaveBeenCalledTimes(1)
    await act(async () => resolve({ ...basePage, version: 4 }))
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
  })

  it.each([
    [{ response: { status: 500, data: { detail: 'db locked' } } }, 'db locked'],
    [{ response: { status: 400, data: { detail: { message: 'bad title' } } } }, 'bad title'],
    [new Error('Network Error'), 'Network Error'],
    [{}, 'Save failed'],
  ])('shows a save error (%#)', async (err, text) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.pagesStore.updatePage.mockRejectedValue(err)
    await ready()
    fireEvent.click(saveBtn())
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(saveBtn()).not.toBeDisabled()
    errSpy.mockRestore()
  })
  it('shows a title-length message for a 422 on the title', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.pagesStore.updatePage.mockRejectedValue({
      message: 'Request failed with status code 422',
      response: { status: 422, data: { detail: [{ loc: ['body', 'title'], msg: 'too long' }] } },
    })
    await ready()
    fireEvent.click(saveBtn())
    expect(await screen.findByText(/title is too long/i)).toBeInTheDocument()
    expect(screen.queryByText(/status code 422/)).toBeNull()
    errSpy.mockRestore()
  })

  it('warns and blocks saving when the title exceeds 500 characters', async () => {
    await ready()
    typeTitle('x'.repeat(501))
    expect(await screen.findByText(/title is too long/i)).toBeInTheDocument()
    expect(saveBtn()).toBeDisabled()
    expect(h.pagesStore.updatePage).not.toHaveBeenCalled()
  })
})

describe('PageEdit edit conflicts', () => {
  const conflictErr = (detail) => ({ response: { status: 409, data: { detail } } })
  let errSpy
  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => errSpy.mockRestore())

  async function toConflict(detail = { current_version: 5, your_version: 3, message: 'Someone else saved.' }) {
    h.pagesStore.updatePage.mockRejectedValueOnce(conflictErr(detail))
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    fireEvent.click(saveBtn())
    await screen.findByText('⚠ Edit conflict')
  }

  it('shows the server versions and message', async () => {
    await toConflict()
    expect(screen.getByText(/Someone else saved\. \(server version 5, your version 3\)/)).toBeInTheDocument()
  })

  it('uses a default message when the server gives none', async () => {
    await toConflict(null)
    expect(screen.getByText(/This page was modified by someone else/)).toBeInTheDocument()
  })

  it('reloads the latest version and remounts the editor when discarding mine', async () => {
    await toConflict()
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, title: 'Newer', content_md: 'server body', version: 5 })
    const mountsBefore = h.editorMounts
    // 重新掛載的計數在新編輯器的 effect 裡才加一；在 act 外點擊時 waitFor 可能在
    // effect 跑之前就回來，CI 負載高時會讀到舊的次數。
    await act(async () => {
      fireEvent.click(screen.getByText('Discard mine & load latest'))
    })
    expect(screen.queryByText('⚠ Edit conflict')).toBeNull()
    expect(confirmMock).toHaveBeenCalledWith('Discard your changes and load the latest version?')
    expect(titleBox()).toHaveTextContent('Newer')
    expect(screen.getByTestId('editor')).toHaveAttribute('data-default', 'server body')
    expect(h.editorMounts).toBe(mountsBefore + 1)
    // Nothing is dirty after reloading
    expect(screen.getByText('No changes yet')).toBeInTheDocument()
    // The next save uses the reloaded version
    typeTitle('Newer 2')
    fireEvent.click(saveBtn())
    await screen.findByText('viewing page')
    expect(h.pagesStore.updatePage.mock.calls.at(-1)[1].base_version).toBe(5)
  })

  it('keeps my edits when the reload confirm is declined', async () => {
    await toConflict()
    confirmMock.mockReturnValue(false)
    fireEvent.click(screen.getByText('Discard mine & load latest'))
    await waitFor(() => expect(confirmMock).toHaveBeenCalled())
    expect(screen.getByText('⚠ Edit conflict')).toBeInTheDocument()
  })

  it('logs a failed reload', async () => {
    await toConflict()
    h.pagesStore.getPage.mockRejectedValue(new Error('offline'))
    fireEvent.click(screen.getByText('Discard mine & load latest'))
    await waitFor(() => expect(errSpy).toHaveBeenCalledWith('Failed to reload:', expect.any(Error)))
  })

  it('overwrites with mine after showing a size summary', async () => {
    await toConflict()
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, content_md: 'abc', version: 6 })
    fireEvent.click(screen.getByText('Overwrite with mine'))
    await screen.findByText('viewing page')
    expect(confirmMock.mock.calls[0][0]).toContain('overwrite 3 chars of server content with 12 chars')
    expect(h.pagesStore.updatePage.mock.calls.at(-1)[1].base_version).toBe(6)
  })

  it('says when the server content matches mine', async () => {
    await toConflict()
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, content_md: 'changed body', version: 6 })
    confirmMock.mockReturnValue(false)
    fireEvent.click(screen.getByText('Overwrite with mine'))
    await waitFor(() => expect(confirmMock).toHaveBeenCalled())
    expect(confirmMock.mock.calls[0][0]).toContain('Server content matches yours')
    expect(h.pagesStore.updatePage).toHaveBeenCalledTimes(1)
    expect(screen.getByText('⚠ Edit conflict')).toBeInTheDocument()
  })

  it('handles empty content on both sides', async () => {
    h.pagesStore.getPage.mockResolvedValueOnce({ ...basePage, content_md: '' })
    h.pagesStore.updatePage.mockRejectedValueOnce(conflictErr({}))
    await ready()
    typeTitle('T2')
    fireEvent.click(saveBtn())
    await screen.findByText('⚠ Edit conflict')
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, content_md: null, version: 9 })
    confirmMock.mockReturnValue(false)
    fireEvent.click(screen.getByText('Overwrite with mine'))
    await waitFor(() => expect(confirmMock).toHaveBeenCalled())
    expect(confirmMock.mock.calls[0][0]).toContain('Server content matches yours')
  })

  it('reports when the latest version cannot be fetched for overwrite', async () => {
    await toConflict()
    h.pagesStore.getPage.mockRejectedValue(new Error('offline'))
    fireEvent.click(screen.getByText('Overwrite with mine'))
    expect(await screen.findByText('Could not fetch latest server version. Try again.')).toBeInTheDocument()
  })
})

describe('PageEdit cancel and keyboard', () => {
  it('cancels straight back to the page when clean', async () => {
    await ready()
    fireEvent.click(cancelBtn())
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
    expect(confirmMock).not.toHaveBeenCalled()
  })

  it('asks before cancelling dirty edits', async () => {
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    confirmMock.mockReturnValue(false)
    fireEvent.click(cancelBtn())
    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining('You have unsaved changes. Leave without saving?')))
    expect(screen.getByTestId('editor')).toBeInTheDocument()
    confirmMock.mockReturnValue(true)
    fireEvent.click(cancelBtn())
    expect(await screen.findByText('viewing page')).toBeInTheDocument()
    expect(clearDraft).toHaveBeenCalled()
  })

  it('Tab or Enter from the title focuses the editor; editor tab-out moves on to Save in the rail, in reading order', async () => {
    await ready()
    const title = titleBox()
    fireEvent.keyDown(title, { key: 'Tab', shiftKey: true })
    fireEvent.keyDown(title, { key: 'a' })
    expect(h.editorApi.focus).not.toHaveBeenCalled()
    fireEvent.keyDown(title, { key: 'Tab' })
    expect(h.editorApi.focus).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(h.editorApi.focus).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByText('tab-out'))
    const rail = screen.getAllByRole('toolbar').at(-1)
    const save = within(rail).getByRole('button', { name: 'Save' })
    expect(document.activeElement).toBe(save)

    // 右欄排在標題和內文之後，Tab 依序走標題 → 內文 → 儲存 → 取消，然後離開頁面
    const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(title, screen.getByText('tab-out'))).toBe(true)
    expect(follows(screen.getByText('tab-out'), save)).toBe(true)
    expect(follows(save, within(rail).getByRole('button', { name: 'Cancel' }))).toBe(true)
  })
})

describe('PageEdit drafts', () => {
  const draft = { title: 'Draft title', content: 'draft body', baseVersion: 2, savedAt: Date.now() }

  it('clears a draft identical to the server copy without offering it', async () => {
    loadDraft.mockResolvedValue({ title: 'Deploy guide', content: 'body', savedAt: 1 })
    await ready()
    expect(clearDraft).toHaveBeenCalledWith(SLUG)
    expect(screen.queryByText('Unsaved draft found')).toBeNull()
  })

  it('offers a differing draft and restores it into the editor', async () => {
    loadDraft.mockResolvedValue(draft)
    await ready()
    expect(screen.getByText('Unsaved draft found')).toBeInTheDocument()
    expect(screen.getByText(/draft is based on v2, current is v3/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Restore draft'))
    expect(screen.queryByText('Unsaved draft found')).toBeNull()
    expect(titleBox()).toHaveTextContent('Draft title')
    expect(screen.getByTestId('editor')).toHaveAttribute('data-default', 'draft body')
    // Saving uses the draft's base version so a stale draft hits the 409 flow
    fireEvent.click(saveBtn())
    await screen.findByText('viewing page')
    expect(h.pagesStore.updatePage.mock.calls[0][1].base_version).toBe(2)
  })

  it('restores a draft without a base version and keeps the page version', async () => {
    loadDraft.mockResolvedValue({ ...draft, baseVersion: null })
    await ready()
    expect(screen.queryByText(/draft is based on/)).toBeNull()
    fireEvent.click(screen.getByText('Restore draft'))
    fireEvent.click(saveBtn())
    await screen.findByText('viewing page')
    expect(h.pagesStore.updatePage.mock.calls[0][1].base_version).toBe(3)
  })

  it('discards an offered draft', async () => {
    loadDraft.mockResolvedValue({ ...draft, baseVersion: 3 })
    await ready()
    expect(screen.queryByText(/draft is based on/)).toBeNull()
    clearDraft.mockClear()
    fireEvent.click(screen.getByText('Discard draft'))
    expect(clearDraft).toHaveBeenCalledWith(SLUG)
    expect(screen.queryByText('Unsaved draft found')).toBeNull()
    expect(titleBox()).toHaveTextContent('Deploy guide')
  })
})

describe('PageEdit draft sync and other editors', () => {
  it('says whether the draft is safe on the server', async () => {
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    expect(await screen.findByText('Draft saved', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    expect(saveDraft).toHaveBeenCalledWith(SLUG, { title: 'Deploy guide', content: 'changed body', baseVersion: 3 })
  })

  it('warns when the draft could not be saved to the server', async () => {
    saveDraft.mockRejectedValue(new Error('offline'))
    await ready()
    fireEvent.click(screen.getByText('edit-body'))
    expect(await screen.findByText('Draft not synced', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('shows who else is editing the page', async () => {
    api.post.mockImplementation(async (url) => (url === `/pages/${SLUG}/editing`
      ? { data: { editors: [
        { id: 2, username: 'alice', display_name: 'Alice', since: '2026-12-02T03:00:00+00:00' },
        { id: 3, username: 'bob', display_name: '', since: '2026-12-02T03:05:00+00:00' },
      ] } }
      : { data: {} }))
    await ready()
    const note = await screen.findByRole('status', { name: 'Other editors' })
    expect(note).toHaveTextContent('Alice and bob are also editing this page')
    expect(api.post).toHaveBeenCalledWith(`/pages/${SLUG}/editing`)
  })

  it('shows nothing when nobody else is editing', async () => {
    await ready()
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/pages/${SLUG}/editing`))
    expect(screen.getByRole('status', { name: 'Other editors' })).toBeEmptyDOMElement()
  })
})

describe('PageEdit media picker and mindmap', () => {
  it('opens the media picker and inserts the picked snippet', async () => {
    await ready()
    fireEvent.click(screen.getByText('open-media'))
    fireEvent.click(screen.getByText('pick-media'))
    expect(h.editorApi.insertText).toHaveBeenCalledWith('\n![x](/m.png)\n')
    fireEvent.click(screen.getByText('close-media'))
    expect(screen.queryByTestId('media-picker')).toBeNull()
  })
})

describe('PageEdit mindmap blocks', () => {
  const source = () => screen.getByRole('textbox', { name: 'Mindmap source' })

  it('inserts a new mindmap block from the slash menu', async () => {
    await ready()
    fireEvent.click(screen.getByText('open-mindmap'))
    expect(screen.getByRole('heading', { name: 'Insert mindmap' })).toBeInTheDocument()
    expect(source().value).toMatch(/^# /)
    fireEvent.change(source(), { target: { value: '# Plan\n## Build' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
    expect(h.editorApi.insertMindmap).toHaveBeenCalledWith({ content: '# Plan\n## Build', layout: 'lr' })
    expect(h.editorApi.updateMindmap).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('edits the mindmap block clicked in the editor', async () => {
    await ready()
    fireEvent.click(screen.getByText('click-drawn-mindmap'))
    expect(screen.getByRole('heading', { name: 'Edit mindmap' })).toBeInTheDocument()
    expect(source()).toHaveValue('# Second\n## B')
    fireEvent.change(source(), { target: { value: '# Second\n## C' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
    expect(h.editorApi.updateMindmap).toHaveBeenCalledWith('7', { content: '# Second\n## C', layout: 'rl' })
    expect(h.editorApi.insertMindmap).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.editorApi.focus).toHaveBeenCalled()
  })

  it('leaves the article untouched when the mindmap dialog is cancelled', async () => {
    await ready()
    fireEvent.click(screen.getByText('open-mindmap'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.editorApi.focus).toHaveBeenCalled()
    expect(h.editorApi.insertMindmap).not.toHaveBeenCalled()
    expect(h.editorApi.updateMindmap).not.toHaveBeenCalled()
  })
})

describe('PageEdit switching from and to the view page', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  })

  function ViewState() {
    const { state } = useLocation()
    return <output data-testid="view-state">{JSON.stringify(state)}</output>
  }

  function renderHandedOver(handoff) {
    return render(
      <MemoryRouter initialEntries={[{ pathname: `/page/${SLUG}/edit`, state: { scrollAnchor: { offset: 0, blocks: [] }, handoff } }]}>
        <Routes>
          <Route path="/page/:slug/edit" element={<PageEdit />} />
          <Route path="/page/:slug" element={<ViewState />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  async function handedBack() {
    const state = JSON.parse((await screen.findByTestId('view-state')).textContent)
    return { state, snapshot: receivePage(state.handoff, SLUG) }
  }

  it('opens with the page the view handed over, without a loading skeleton', () => {
    h.pagesStore.getPage = vi.fn(() => new Promise(() => {}))
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    expect(screen.queryByLabelText('Loading...')).toBeNull()
    expect(titleBox()).toHaveTextContent('Deploy guide')
    expect(screen.getByTestId('editor')).toHaveAttribute('data-default', 'body')
  })

  it('shows the page body as text until the editor is ready', () => {
    h.editorAutoReady = false
    h.pagesStore.getPage = vi.fn(() => new Promise(() => {}))
    renderHandedOver(handOffPage({ page: { ...basePage, content_md: 'Hello **world**' } }))
    expect(screen.getByText('world', { selector: 'strong' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('editor-ready'))
    expect(screen.queryByText('world', { selector: 'strong' })).toBeNull()
  })

  it('loads with a skeleton when the handed-over page belongs to another page', () => {
    h.pagesStore.getPage = vi.fn(() => new Promise(() => {}))
    renderHandedOver(handOffPage({ page: { ...basePage, slug: 'Other123' } }))
    expect(screen.getByLabelText('Loading...')).toHaveAttribute('aria-busy', 'true')
  })

  it('switches to the server copy when it is newer and nothing was typed', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, version: 4, content_md: 'newer body' })
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    await waitFor(() => expect(screen.getByTestId('editor')).toHaveAttribute('data-default', 'newer body'))
    fireEvent.click(saveBtn())
    await handedBack()
    expect(h.pagesStore.updatePage.mock.calls[0][1]).toMatchObject({ content_md: 'newer body', base_version: 4 })
  })

  it('keeps what was typed when a newer server copy arrives, saving against the version it was typed on', async () => {
    let resolve
    h.pagesStore.getPage = vi.fn(() => new Promise((r) => { resolve = r }))
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    fireEvent.click(screen.getByText('edit-body'))
    const mounts = h.editorMounts
    await act(async () => resolve({ ...basePage, version: 4, content_md: 'newer body' }))
    expect(h.editorMounts).toBe(mounts)
    fireEvent.click(saveBtn())
    await handedBack()
    expect(h.pagesStore.updatePage.mock.calls[0][1]).toMatchObject({ content_md: 'changed body', base_version: 3 })
  })

  it('still sends read-only users to the view page', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, effective_permission: 'read' })
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    expect(await screen.findByTestId('view-state')).toHaveTextContent('null')
  })

  it('offers the page to the Ctrl+E shortcut', () => {
    h.pagesStore.getPage = vi.fn(() => new Promise(() => {}))
    renderHandedOver(handOffPage({ page: { ...basePage }, bookmarked: true }))
    expect(receivePage(handOffShownPage(SLUG), SLUG)).toMatchObject({ bookmarked: true, page: { content_md: 'body' } })
  })

  it('still offers a saved draft', async () => {
    loadDraft.mockResolvedValue({ title: 'Draft title', content: 'draft body', baseVersion: 3, savedAt: Date.now() })
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    expect(await screen.findByText('Unsaved draft found')).toBeInTheDocument()
  })

  it('hands the saved page back to the view along with what the view had', async () => {
    const viewed = { ...basePage, review: { status: 'ok' } }
    h.pagesStore.getPage.mockResolvedValue(viewed)
    // PUT 回的是 pages 那一列，沒有作者、權限、審閱這些只有 GET 才帶的欄位
    h.pagesStore.updatePage.mockResolvedValue({
      id: 1, slug: SLUG, title: 'Deploy guide', content_md: 'changed body', version: 4, updated_at: '2026-12-10 08:00:00',
    })
    renderHandedOver(handOffPage({ page: viewed, bookmarked: true }))
    fireEvent.click(screen.getByText('edit-body'))
    fireEvent.click(saveBtn())
    const { state, snapshot } = await handedBack()
    expect(state.saved).toBe(true)
    expect(snapshot.bookmarked).toBe(true)
    expect(snapshot.page).toMatchObject({
      content_md: 'changed body',
      version: 4,
      updated_at: '2026-12-10 08:00:00',
      effective_permission: 'write',
      review: { status: 'ok' },
    })
  })

  it('hands the page back unchanged on cancel', async () => {
    renderHandedOver(handOffPage({ page: { ...basePage } }))
    fireEvent.click(cancelBtn())
    const { snapshot } = await handedBack()
    expect(snapshot.page).toMatchObject({ title: 'Deploy guide', content_md: 'body', version: 3 })
  })
})

describe('PageEdit page header matches the page view', () => {
  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  it('keeps the breadcrumbs, author, date and tags that the page view shows above the text', async () => {
    const tags = h.tagsStore
    h.tagsStore = { ...tags, pageTags: [{ id: 1, name: 'ops' }] }
    try {
      h.pagesStore.getPage.mockResolvedValue({ ...basePage, author_name: 'Alice', updated_at: '2026-04-01T00:00:00Z' })
      await ready()
      const paper = document.querySelector('[data-reading-body]')
      for (const el of [
        screen.getByRole('navigation', { name: 'Breadcrumb' }),
        screen.getByText('Alice'),
        screen.getByText(/^Updated /),
        screen.getByText('ops'),
      ]) {
        expect(follows(el, paper)).toBe(true)
      }
    } finally {
      h.tagsStore = tags
    }
  })

  it('keeps the public-page warning out of the space above the text', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, is_public: true })
    await ready()
    const paper = document.querySelector('[data-reading-body]')
    for (const warning of screen.getAllByText(/publicly accessible/)) {
      expect(follows(paper, warning)).toBe(true)
    }
  })

  it('empties the title field completely when its text is deleted, so the placeholder shows', async () => {
    await ready()
    const title = titleBox()
    title.innerHTML = '<br>'
    fireEvent.input(title)
    expect(title).toBeEmptyDOMElement()
    expect(saveBtn()).toBeDisabled()
  })

  it('lets the reader close the floating public-page warning', async () => {
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, is_public: true })
    await ready()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getAllByText(/publicly accessible/)).toHaveLength(1)
  })

  it('puts the floating public-page warning away after a few seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      h.pagesStore.getPage.mockResolvedValue({ ...basePage, is_public: true })
      await ready()
      expect(screen.getAllByText(/publicly accessible/)).toHaveLength(2)
      await act(async () => vi.advanceTimersByTime(6000))
      expect(screen.getAllByText(/publicly accessible/)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists the headings of the text in the table of contents while the editor is starting', async () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
    h.editorAutoReady = false
    h.pagesStore.getPage.mockResolvedValue({ ...basePage, content_md: '## Setup\n\ntext' })
    await ready()
    expect(await screen.findByRole('link', { name: 'Setup' })).toBeInTheDocument()
  })
})
