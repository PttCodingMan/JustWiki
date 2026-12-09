import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

const pagesStore = {
  tree: [],
  createPage: vi.fn(),
  fetchTree: vi.fn(),
}
let authStore = { user: { id: 1, role: 'editor' } }

// The editor mock exposes the same imperative handle the real one does and
// records the props the page passes so tests can drive editor callbacks.
const editor = {
  props: null,
  markdown: undefined,
  insertText: vi.fn(),
  insertMindmap: vi.fn(),
  focus: vi.fn(),
}
const drawio = { props: null }
const picker = { props: null }

vi.mock('../store/usePages', () => ({ default: (sel) => (sel ? sel(pagesStore) : pagesStore) }))
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../components/Editor/Editor', async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import('react')
  return {
    default: forwardRef(function MockEditor(props, ref) {
      useEffect(() => {
        editor.props = props
      })
      useImperativeHandle(ref, () => ({
        getMarkdown: () => editor.markdown,
        insertText: editor.insertText,
        insertMindmap: editor.insertMindmap,
        focus: editor.focus,
      }))
      return <div data-testid="editor">{props.defaultValue}</div>
    }),
  }
})
vi.mock('../components/Editor/MediaPickerModal', async () => {
  const { useEffect } = await import('react')
  return {
    default: function MockMediaPicker(props) {
      useEffect(() => {
        picker.props = props
      })
      return props.open ? <div data-testid="media-picker" /> : null
    },
  }
})
vi.mock('../components/DrawioModal', async () => {
  const { useEffect } = await import('react')
  return {
    default: function MockDrawio(props) {
      useEffect(() => {
        drawio.props = props
      })
      return props.open ? <div data-testid="drawio" /> : null
    },
  }
})
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}))

import api from '../api/client'
import NewPage from './NewPage'

const templates = [
  { id: 7, name: 'Meeting notes', description: 'Agenda and actions', content_md: '# Agenda' },
]

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderNew(url = '/new') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/new" element={<><NewPage /><Where /></>} />
        <Route path="/" element={<div>home</div>} />
        <Route path="/page/:slug" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function startBlank(url) {
  renderNew(url)
  fireEvent.click(await screen.findByRole('button', { name: /Blank Page/ }))
  return screen.getByPlaceholderText('Page title')
}

beforeEach(() => {
  authStore = { user: { id: 1, role: 'editor' } }
  pagesStore.tree = []
  pagesStore.createPage.mockReset()
  pagesStore.fetchTree.mockReset()
  pagesStore.fetchTree.mockResolvedValue(undefined)
  editor.markdown = undefined
  editor.insertText.mockReset()
  editor.insertMindmap.mockReset()
  editor.focus.mockReset()
  api.get.mockReset()
  api.post.mockReset()
  api.put.mockReset()
  api.get.mockResolvedValue({ data: templates })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('NewPage template picker', () => {
  it('lists the templates fetched from the server', async () => {
    renderNew()
    expect(screen.getByRole('heading', { name: 'New Page' })).toBeInTheDocument()
    expect(await screen.findByText('Meeting notes')).toBeInTheDocument()
    expect(screen.getByText('Agenda and actions')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/templates')
  })

  it('starts the editor with the chosen template and lets the user switch back', async () => {
    renderNew()
    fireEvent.click(await screen.findByText('Meeting notes'))
    expect(screen.getByTestId('editor')).toHaveTextContent('# Agenda')
    expect(screen.getByText('Template: Meeting notes')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByRole('heading', { name: 'New Page' })).toBeInTheDocument()
  })

  it('offers no page type to choose: every page is an article', async () => {
    renderNew()
    await screen.findByText('Meeting notes')
    expect(screen.queryByRole('button', { name: /Mindmap/ })).not.toBeInTheDocument()
  })

  it('sends viewers back home', async () => {
    authStore = { user: { id: 2, role: 'viewer' } }
    renderNew()
    expect(await screen.findByText('home')).toBeInTheDocument()
  })
})

describe('NewPage creating a page', () => {
  it('keeps Create disabled until a title is typed', async () => {
    const title = await startBlank()
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    fireEvent.change(title, { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
  })

  it('creates the page from the live editor markdown and opens it', async () => {
    pagesStore.createPage.mockResolvedValue({ slug: 'Ab12Cd34' })
    renderNew()
    fireEvent.click(await screen.findByText('Meeting notes'))
    fireEvent.change(screen.getByPlaceholderText('Page title'), { target: { value: 'Standup' } })
    editor.markdown = 'line one<br>line two'
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/page/Ab12Cd34'))
    expect(pagesStore.createPage).toHaveBeenCalledWith({
      title: 'Standup',
      content_md: 'line one  \nline two',
      template_id: 7,
      parent_id: null,
    })
    expect(pagesStore.fetchTree).toHaveBeenCalled()
  })

  it('falls back to the tracked content when the editor has no live markdown', async () => {
    pagesStore.createPage.mockResolvedValue({ slug: 'x' })
    const title = await startBlank()
    fireEvent.change(title, { target: { value: 'Notes' } })
    act(() => editor.props.onChange('typed body'))
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await waitFor(() => expect(pagesStore.createPage).toHaveBeenCalled())
    expect(pagesStore.createPage.mock.calls[0][0]).toMatchObject({
      content_md: 'typed body',
      template_id: undefined,
    })
  })

  it('shows the server error and lets the user retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    pagesStore.createPage.mockRejectedValueOnce({ response: { data: { detail: 'Title taken' } } })
    const title = await startBlank()
    fireEvent.change(title, { target: { value: 'Dup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Title taken')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
  })

  it('survives a validation error whose detail is a list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    pagesStore.createPage.mockRejectedValueOnce({
      message: 'Request failed with status code 422',
      response: { status: 422, data: { detail: [{ loc: ['body', 'title'], msg: 'too long', type: 'string_too_long' }] } },
    })
    const title = await startBlank()
    fireEvent.change(title, { target: { value: 'Dup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Request failed with status code 422')).toBeInTheDocument()
    expect(title).toHaveValue('Dup')
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
  })

  it('limits the title to the length the server accepts', async () => {
    const title = await startBlank()
    expect(title).toHaveAttribute('maxLength', '500')
  })

  it('falls back to a generic error message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    pagesStore.createPage.mockRejectedValueOnce({})
    const title = await startBlank()
    fireEvent.change(title, { target: { value: 'Dup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Create failed')).toBeInTheDocument()
  })

  it('moves focus from the title into the editor on Tab and on to the toolbar on tab-out', async () => {
    const title = await startBlank()
    fireEvent.keyDown(title, { key: 'Tab' })
    expect(editor.focus).toHaveBeenCalled()
    fireEvent.change(title, { target: { value: 'T' } })
    act(() => editor.props.onTabOut())
    const first = screen.getByRole('button', { name: 'Use template' })
    expect(first).toHaveFocus()
    const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(title, first)).toBe(true)
    expect(follows(first, screen.getByRole('button', { name: 'Cancel' }))).toBe(true)
    expect(follows(screen.getByRole('button', { name: 'Cancel' }), screen.getByRole('button', { name: 'Create' }))).toBe(true)
  })
})

describe('NewPage cancel', () => {
  it('leaves immediately when nothing was typed', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    await startBlank()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('home')).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks before discarding a typed title and stays when declined', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const title = await startBlank()
    fireEvent.change(title, { target: { value: 'Draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/unsaved/i))
    expect(screen.getByPlaceholderText('Page title')).toBeInTheDocument()
  })
})

describe('NewPage parent page', () => {
  it('names the parent when it is already in the tree and creates under it', async () => {
    pagesStore.tree = [{ id: 1, title: 'Root', children: [{ id: 5, title: 'Guides', children: [] }] }]
    pagesStore.createPage.mockResolvedValue({ slug: 'kid' })
    const title = await startBlank('/new?parent=5')
    expect(screen.getByText('Guides')).toBeInTheDocument()
    expect(pagesStore.fetchTree).not.toHaveBeenCalled()

    fireEvent.change(title, { target: { value: 'Child' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(pagesStore.createPage).toHaveBeenCalled())
    expect(pagesStore.createPage.mock.calls[0][0].parent_id).toBe(5)
  })

  it('lets the user drop the parent', async () => {
    pagesStore.tree = [{ id: 5, title: 'Guides' }]
    renderNew('/new?parent=5')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/new$/)
  })

  it('warns when the parent cannot be found and creates a root page instead', async () => {
    pagesStore.fetchTree.mockRejectedValueOnce(new Error('offline'))
    pagesStore.createPage.mockResolvedValue({ slug: 'root' })
    renderNew('/new?parent=99')
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByText(/Parent page #99 not found/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Blank Page/ }))
    fireEvent.change(screen.getByPlaceholderText('Page title'), { target: { value: 'Orphan' } })
    // The warning stays up while writing. Check it before Create: once the page
    // is created it navigates away, and how soon that render lands depends on
    // timer ordering, so asserting on the old page afterwards is a race.
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/page/root'))
    expect(pagesStore.createPage).toHaveBeenCalledTimes(1)
    expect(pagesStore.createPage.mock.calls[0][0].parent_id).toBeNull()
  })

  it('dismisses the missing-parent warning', async () => {
    renderNew('/new?parent=99')
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/new$/)
    expect(screen.queryByText(/not found/)).not.toBeInTheDocument()
  })

  it.each(['abc', '0', '-3', '1.5'])('ignores an invalid parent id %s', async (value) => {
    renderNew(`/new?parent=${value}`)
    await screen.findByText('Meeting notes')
    expect(screen.queryByText(/Sub-page of/)).not.toBeInTheDocument()
    expect(pagesStore.fetchTree).not.toHaveBeenCalled()
  })
})

describe('NewPage embeds', () => {
  it('saves a new draw.io diagram and inserts its directive', async () => {
    api.post.mockResolvedValue({ data: { id: 42 } })
    api.put.mockResolvedValue({ data: {} })
    await startBlank()
    act(() => editor.props.onDrawioOpen())
    expect(await screen.findByTestId('drawio')).toBeInTheDocument()

    await act(() => drawio.props.onSave({ xml: '<x/>', svg: '<svg/>' }))
    expect(api.post).toHaveBeenCalledWith('/diagrams', expect.objectContaining({ xml_data: '<x/>' }))
    expect(api.put).toHaveBeenCalledWith('/diagrams/42', { svg_cache: '<svg/>' })
    expect(editor.insertText).toHaveBeenCalledWith('\n::drawio[42]\n')
    await waitFor(() => expect(screen.queryByTestId('drawio')).not.toBeInTheDocument())
  })

  it('closes the diagram editor even when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.post.mockRejectedValue(new Error('boom'))
    await startBlank()
    act(() => editor.props.onDrawioOpen())
    await screen.findByTestId('drawio')
    await act(() => drawio.props.onSave({ xml: '', svg: '' }))
    expect(editor.insertText).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('drawio')).not.toBeInTheDocument())

    act(() => editor.props.onDrawioOpen())
    await screen.findByTestId('drawio')
    act(() => drawio.props.onClose())
    await waitFor(() => expect(screen.queryByTestId('drawio')).not.toBeInTheDocument())
  })

  it('inserts a mindmap block written in the mindmap dialog', async () => {
    await startBlank()
    act(() => editor.props.onMindmapOpen())
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Mindmap source' }), {
      target: { value: '# Plan\n## Build' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(editor.insertMindmap).toHaveBeenCalledWith({ content: '# Plan\n## Build', layout: 'lr' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('inserts media picked from the library', async () => {
    await startBlank()
    act(() => editor.props.onMediaPickerOpen())
    expect(await screen.findByTestId('media-picker')).toBeInTheDocument()
    act(() => picker.props.onInsert('![a](/m/a.png)'))
    expect(editor.insertText).toHaveBeenCalledWith('\n![a](/m/a.png)\n')
  })
})
