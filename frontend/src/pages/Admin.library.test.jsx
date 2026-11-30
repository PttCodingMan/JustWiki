import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Admin.jsx only exports the page component, so every test renders the full
// admin page and scopes its queries to one section card. All network traffic
// goes through the mocked API client; GETs are answered from a per-test route
// table so each section can be fed independently.

const auth = vi.hoisted(() => ({ user: { id: 1, role: 'admin' } }))

vi.mock('../store/useAuth', () => ({ default: () => auth }))

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

// Milkdown does not run under jsdom; a textarea is enough to drive the
// template forms' onChange contract.
vi.mock('../components/Editor/Editor', () => ({
  default: ({ defaultValue, onChange }) => (
    <textarea
      aria-label="Template content"
      defaultValue={defaultValue}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}))

import api from '../api/client'
import useGroups from '../store/useGroups'
import usePages from '../store/usePages'
import Admin from './Admin'

const GET_DEFAULTS = {
  '/users': { users: [] },
  '/users/deleted': [],
  '/groups': [],
  '/templates': [],
  '/media': [],
  '/diagrams': [],
  '/webhooks': [],
  '/pages/tree': [],
}

let getRoutes = {}

function routeGet(url, config) {
  const handler = url in getRoutes ? getRoutes[url] : GET_DEFAULTS[url]
  if (handler === undefined) return Promise.reject(new Error(`unmocked GET ${url}`))
  if (typeof handler === 'function') return handler(config)
  return Promise.resolve({ data: handler })
}

function apiError(detail, status) {
  const err = new Error(detail || 'request failed')
  err.response = { status, data: detail ? { detail } : {} }
  return err
}

async function renderAdmin() {
  const utils = render(
    <MemoryRouter>
      <Admin />
    </MemoryRouter>,
  )
  // The media panel is the last section to settle on mount.
  await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument())
  return utils
}

function section(title) {
  return screen.getByRole('heading', { level: 2, name: title }).closest('.rounded-2xl')
}

function getCalls(url) {
  return api.get.mock.calls.filter(([u]) => u === url)
}

beforeEach(() => {
  auth.user = { id: 1, role: 'admin' }
  getRoutes = {}
  api.get.mockReset().mockImplementation(routeGet)
  api.post.mockReset().mockResolvedValue({ data: {} })
  api.put.mockReset().mockResolvedValue({ data: {} })
  api.delete.mockReset().mockResolvedValue({ data: {} })
  useGroups.setState({ groups: [], membersByGroup: {}, loading: false })
  usePages.setState({ tree: [] })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(window, 'alert').mockImplementation(() => {})
  vi.spyOn(window, 'prompt').mockReturnValue(null)
  vi.spyOn(window, 'open').mockImplementation(() => null)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function mockClipboard(writeText = vi.fn().mockResolvedValue(undefined)) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

describe('Library: media', () => {
  const media = [
    {
      id: 1, original_name: 'diagram [v2].png', filename: 'abc123.png', url: '/media/abc123.png',
      mime_type: 'image/png', size_bytes: 1024, reference_count: 2, uploaded_by_name: 'alice',
      uploaded_at: '2026-05-06T00:00:00Z',
      referenced_pages: [{ id: 7, slug: 'page0007', title: 'Architecture' }, { id: 8, slug: 'page0008', title: 'Runbook' }],
    },
    {
      id: 2, original_name: 'spec(final).pdf', filename: 'def456.pdf', url: '/media/def456.pdf',
      mime_type: null, size_bytes: 512, reference_count: 0, uploaded_by_name: null, uploaded_at: null,
      referenced_pages: [],
    },
  ]
  const card = () => within(section('Library'))
  const row = (name) => within(card().getByTitle(name).closest('tr'))

  beforeEach(() => {
    getRoutes['/media'] = media
  })

  it('shows a loading state, then an empty library', async () => {
    let resolve
    getRoutes['/media'] = () => new Promise((r) => { resolve = r })
    render(<MemoryRouter><Admin /></MemoryRouter>)
    expect(card().getByText('Loading...')).toBeInTheDocument()

    resolve({ data: [] })
    expect(await card().findByText('No uploaded media yet.')).toBeInTheDocument()
    expect(card().getByText('0 files · 0 B total · 0 unused')).toBeInTheDocument()
  })

  it('treats a non-array response as empty', async () => {
    getRoutes['/media'] = { items: [] }
    await renderAdmin()
    expect(card().getByText('No uploaded media yet.')).toBeInTheDocument()
  })

  it.each([
    [apiError('Media index broken'), 'Media index broken'],
    [new Error('x'), 'Failed to load media'],
  ])('shows load errors (%#)', async (err, message) => {
    getRoutes['/media'] = () => Promise.reject(err)
    await renderAdmin()
    expect(card().getByText(message)).toBeInTheDocument()
    expect(card().queryByText('No uploaded media yet.')).not.toBeInTheDocument()
  })

  it('lists files with previews, sizes and usage', async () => {
    await renderAdmin()
    expect(card().getByText('2 files · 1.5 KB total · 1 unused')).toBeInTheDocument()

    const img = card().getByRole('img', { name: 'diagram [v2].png' })
    expect(img).toHaveAttribute('src', '/media/abc123.png')
    const image = row('diagram [v2].png')
    expect(image.getByText('abc123.png')).toBeInTheDocument()
    expect(image.getByText('1.0 KB')).toBeInTheDocument()
    expect(image.getByText('alice')).toBeInTheDocument()
    expect(image.getByText(new Date('2026-05-06T00:00:00Z').toLocaleDateString())).toBeInTheDocument()
    expect(image.getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(image.getByRole('button', { name: 'Delete' })).toHaveAttribute(
      'title', 'Cannot delete — media is referenced by a live page',
    )

    const file = row('spec(final).pdf')
    expect(file.getByRole('link', { name: 'file' })).toHaveAttribute('href', '/media/def456.pdf')
    expect(file.getByText('unused')).toBeInTheDocument()
    expect(file.getByText('-')).toBeInTheDocument()
    expect(file.getByRole('button', { name: 'Delete' })).toHaveAttribute('title', 'Delete media')
  })

  it('shows the mime type for non-image files', async () => {
    getRoutes['/media'] = [{ ...media[1], mime_type: 'application/pdf' }]
    await renderAdmin()
    expect(card().getByRole('link', { name: 'application/pdf' })).toBeInTheDocument()
  })

  it('expands and collapses the referencing pages', async () => {
    await renderAdmin()
    fireEvent.click(row('diagram [v2].png').getByRole('button', { name: '2 pages' }))
    expect(card().getByText('Referenced by:')).toBeInTheDocument()
    expect(card().getByRole('link', { name: 'Architecture' })).toHaveAttribute('href', '/page/page0007')
    expect(card().getByRole('link', { name: 'Runbook' })).toHaveAttribute('href', '/page/page0008')

    fireEvent.click(row('diagram [v2].png').getByRole('button', { name: '2 pages' }))
    expect(card().queryByText('Referenced by:')).not.toBeInTheDocument()
  })

  it('copies an image embed with brackets stripped from the label', async () => {
    const writeText = mockClipboard()
    await renderAdmin()
    fireEvent.click(row('diagram [v2].png').getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('![diagram v2.png](/media/abc123.png)'))
    expect(await row('diagram [v2].png').findByRole('button', { name: 'Copied!' })).toBeInTheDocument()
  })

  it('copies a plain link for other files and resets the label later', async () => {
    const writeText = mockClipboard()
    await renderAdmin()
    vi.useFakeTimers()
    try {
      await act(async () => {
        fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Copy' }))
      })
      expect(writeText).toHaveBeenCalledWith('[specfinal.pdf](/media/def456.pdf)')
      expect(row('spec(final).pdf').getByRole('button', { name: 'Copied!' })).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(1500))
      expect(row('spec(final).pdf').getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the newer "Copied!" label when an older reset timer fires', async () => {
    mockClipboard()
    await renderAdmin()
    vi.useFakeTimers()
    try {
      await act(async () => {
        fireEvent.click(row('diagram [v2].png').getByRole('button', { name: 'Copy' }))
      })
      await act(() => vi.advanceTimersByTimeAsync(1000))
      await act(async () => {
        fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Copy' }))
      })
      // The first item's timer fires now but must not clear the second label.
      await act(() => vi.advanceTimersByTimeAsync(600))
      expect(row('spec(final).pdf').getByRole('button', { name: 'Copied!' })).toBeInTheDocument()
      expect(row('diagram [v2].png').getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('copes with files missing a name or size', async () => {
    const writeText = mockClipboard()
    getRoutes['/media'] = [{
      id: 3, original_name: null, filename: 'raw.bin', url: '/media/raw.bin', mime_type: 'application/octet-stream',
      size_bytes: null, reference_count: 0, referenced_pages: [],
    }]
    await renderAdmin()
    expect(card().getByText('1 files · 0 B total · 1 unused')).toBeInTheDocument()
    const raw = within(card().getByText('raw.bin').closest('tr'))
    fireEvent.click(raw.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('[](/media/raw.bin)'))
  })

  it('alerts with the snippet when the clipboard is unavailable', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    await renderAdmin()
    fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Copy' }))
    await waitFor(() =>
      expect(window.alert).toHaveBeenCalledWith('Copy failed. Markdown:\n[specfinal.pdf](/media/def456.pdf)'),
    )
  })

  it('deletes an unused file after confirmation', async () => {
    await renderAdmin()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalledWith('Delete "spec(final).pdf"? This cannot be undone.')
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/media/2'))
    await waitFor(() => expect(card().queryByTitle('spec(final).pdf')).not.toBeInTheDocument())
    expect(card().getByText('1 files · 1.0 KB total · 0 unused')).toBeInTheDocument()
  })

  it('never deletes referenced files', async () => {
    await renderAdmin()
    // Even with the disabled attribute stripped, nothing is deleted.
    const btn = row('diagram [v2].png').getByRole('button', { name: 'Delete' })
    btn.disabled = false
    fireEvent.click(btn)
    expect(window.confirm).not.toHaveBeenCalled()
    expect(api.delete).not.toHaveBeenCalled()
  })

  it.each([
    [apiError('File locked'), 'File locked'],
    [new Error('x'), 'Failed to delete media'],
  ])('alerts when deleting fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('spec(final).pdf').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
    expect(card().getByTitle('spec(final).pdf')).toBeInTheDocument()
  })

  it('reloads on refresh', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(getCalls('/media')).toHaveLength(2))
  })
})

describe('Library: diagrams', () => {
  const diagrams = [
    {
      id: 5, name: 'Network', has_svg: true, reference_count: 2, created_by_name: 'bob',
      created_at: '2026-06-07T00:00:00Z',
      referenced_pages: [
        { id: 1, slug: 'live0001', title: 'Infra', deleted: false },
        { id: 2, slug: 'gone0001', title: 'Old Infra', deleted: true },
      ],
    },
    { id: 6, name: 'Sketch', has_svg: false, reference_count: 0, created_by_name: null, created_at: null, referenced_pages: [] },
  ]
  const card = () => within(section('Library'))
  const row = (name) => within(card().getByTitle(name).closest('tr'))

  async function openDiagrams() {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Diagrams' }))
    await waitFor(() => expect(card().queryByText('Loading...')).not.toBeInTheDocument())
  }

  beforeEach(() => {
    getRoutes['/diagrams'] = diagrams
  })

  it('switches between the media and diagram tabs', async () => {
    await openDiagrams()
    expect(getCalls('/diagrams')).toHaveLength(1)
    expect(card().getByRole('button', { name: 'Diagrams' })).toHaveClass('bg-primary')
    expect(card().getByText('2 diagrams · 1 unused')).toBeInTheDocument()

    fireEvent.click(card().getByRole('button', { name: 'Images & Files' }))
    await waitFor(() => expect(card().getByText('No uploaded media yet.')).toBeInTheDocument())
  })

  it('shows an empty state and handles malformed responses', async () => {
    getRoutes['/diagrams'] = 'not a list'
    await openDiagrams()
    expect(card().getByText('No diagrams yet.')).toBeInTheDocument()
  })

  it.each([
    [apiError('Diagram store offline'), 'Diagram store offline'],
    [new Error('x'), 'Failed to load diagrams'],
  ])('shows load errors (%#)', async (err, message) => {
    getRoutes['/diagrams'] = () => Promise.reject(err)
    await openDiagrams()
    expect(await card().findByText(message)).toBeInTheDocument()
  })

  it('lists diagrams with previews and owners', async () => {
    await openDiagrams()
    const network = row('Network')
    expect(network.getByRole('img', { name: 'Network' })).toHaveAttribute('src', '/api/diagrams/5/svg')
    expect(network.getByText('id #5')).toBeInTheDocument()
    expect(network.getByText('bob')).toBeInTheDocument()
    expect(network.getByText(new Date('2026-06-07T00:00:00Z').toLocaleDateString())).toBeInTheDocument()
    expect(network.getByRole('button', { name: 'Delete' })).toBeDisabled()

    const sketch = row('Sketch')
    expect(sketch.getByText('no preview')).toBeInTheDocument()
    expect(sketch.getByText('unused')).toBeInTheDocument()
    expect(sketch.getByText('-')).toBeInTheDocument()
    expect(sketch.getByRole('button', { name: 'Delete' })).toHaveAttribute('title', 'Delete diagram')
  })

  it('filters to unused diagrams', async () => {
    await openDiagrams()
    fireEvent.click(card().getByRole('checkbox', { name: 'Show unused only' }))
    expect(card().queryByTitle('Network')).not.toBeInTheDocument()
    expect(card().getByTitle('Sketch')).toBeInTheDocument()
  })

  it('explains when the filter hides everything', async () => {
    getRoutes['/diagrams'] = [diagrams[0]]
    await openDiagrams()
    fireEvent.click(card().getByRole('checkbox', { name: 'Show unused only' }))
    expect(card().getByText('No diagrams match the current filter.')).toBeInTheDocument()
    expect(card().queryByRole('table')).not.toBeInTheDocument()
  })

  it('expands referencing pages and marks trashed ones', async () => {
    await openDiagrams()
    fireEvent.click(row('Network').getByRole('button', { name: '2 pages' }))
    expect(card().getByRole('link', { name: 'Infra' })).toHaveAttribute('href', '/page/live0001')
    const trashed = card().getByRole('link', { name: 'Old Infra (in trash)' })
    expect(trashed).toHaveAttribute('title', 'This page is currently in the trash')
    expect(card().getByRole('link', { name: 'Infra' })).not.toHaveAttribute('title')

    fireEvent.click(row('Network').getByRole('button', { name: '2 pages' }))
    expect(card().queryByRole('link', { name: 'Infra' })).not.toBeInTheDocument()
  })

  it('copies the drawio directive', async () => {
    const writeText = mockClipboard()
    await openDiagrams()
    vi.useFakeTimers()
    try {
      await act(async () => {
        fireEvent.click(row('Sketch').getByRole('button', { name: 'Copy' }))
      })
      expect(writeText).toHaveBeenCalledWith('::drawio[6]')
      expect(row('Sketch').getByRole('button', { name: 'Copied!' })).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(1500))
      expect(row('Sketch').getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('alerts with the directive when copying fails', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    await openDiagrams()
    fireEvent.click(row('Network').getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Copy failed. Directive:\n::drawio[5]'))
  })

  it('deletes an unused diagram after confirmation', async () => {
    await openDiagrams()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('Sketch').getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalledWith('Delete "Sketch"? This cannot be undone.')
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(row('Sketch').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/diagrams/6'))
    await waitFor(() => expect(card().queryByTitle('Sketch')).not.toBeInTheDocument())
  })

  it('never deletes referenced diagrams', async () => {
    await openDiagrams()
    const btn = row('Network').getByRole('button', { name: 'Delete' })
    btn.disabled = false
    fireEvent.click(btn)
    expect(window.confirm).not.toHaveBeenCalled()
    expect(api.delete).not.toHaveBeenCalled()
  })

  it.each([
    [apiError('Diagram busy'), 'Diagram busy'],
    [new Error('x'), 'Failed to delete diagram'],
  ])('alerts when deleting fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await openDiagrams()
    fireEvent.click(row('Sketch').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('reloads on refresh', async () => {
    await openDiagrams()
    fireEvent.click(card().getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(getCalls('/diagrams')).toHaveLength(2))
  })
})

describe('Templates', () => {
  const templates = [
    { id: 1, name: 'Meeting notes', description: 'Weekly sync', content_md: '# Notes', created_at: '2026-07-08T00:00:00Z' },
    { id: 2, name: 'Bare', description: '', content_md: 'x', created_at: null },
  ]
  const card = () => within(section('Templates'))
  const row = (name) => within(card().getByText(name).closest('tr'))

  beforeEach(() => {
    getRoutes['/templates'] = templates
  })

  it('shows an empty state, also for a null response', async () => {
    getRoutes['/templates'] = null
    await renderAdmin()
    expect(card().getByText('No templates yet.')).toBeInTheDocument()
  })

  it('lists templates', async () => {
    await renderAdmin()
    expect(row('Meeting notes').getByText('Weekly sync')).toBeInTheDocument()
    expect(row('Meeting notes').getByText(new Date('2026-07-08T00:00:00Z').toLocaleDateString())).toBeInTheDocument()
    expect(row('Bare').getAllByText('-')).toHaveLength(2)
  })

  it('requires content before creating', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    fireEvent.change(card().getByPlaceholderText('Template name'), { target: { value: 'New' } })
    fireEvent.change(card().getByLabelText('Template content'), { target: { value: '   ' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))
    expect(card().getByText('Content is required')).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('creates a template and reloads the list', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    fireEvent.change(card().getByPlaceholderText('Template name'), { target: { value: 'Retro' } })
    fireEvent.change(card().getByPlaceholderText('Description (optional)'), { target: { value: 'Sprint retro' } })
    fireEvent.change(card().getByLabelText('Template content'), { target: { value: '## Went well' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/templates', {
        name: 'Retro', description: 'Sprint retro', content_md: '## Went well',
      }),
    )
    await waitFor(() => expect(card().queryByPlaceholderText('Template name')).not.toBeInTheDocument())
    expect(getCalls('/templates')).toHaveLength(2)
  })

  it.each([
    [apiError('Duplicate name'), 'Duplicate name'],
    [new Error('x'), 'Failed to create template'],
  ])('shows create failures (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    fireEvent.change(card().getByPlaceholderText('Template name'), { target: { value: 'Retro' } })
    fireEvent.change(card().getByLabelText('Template content'), { target: { value: 'body' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))
    expect(await card().findByText(message)).toBeInTheDocument()
  })

  it('cancels and resets the create form', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    fireEvent.change(card().getByPlaceholderText('Template name'), { target: { value: 'Draft' } })
    fireEvent.click(card().getByRole('button', { name: 'Cancel' }))
    expect(card().queryByPlaceholderText('Template name')).not.toBeInTheDocument()

    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    expect(card().getByPlaceholderText('Template name')).toHaveValue('')
    // The header button toggles the form closed too.
    fireEvent.click(card().getByRole('button', { name: '+ Add Template' }))
    expect(card().queryByPlaceholderText('Template name')).not.toBeInTheDocument()
  })

  it('edits a template in a modal', async () => {
    await renderAdmin()
    fireEvent.click(row('Meeting notes').getByRole('button', { name: 'Edit' }))
    const modal = within(card().getByRole('heading', { name: 'Edit Template' }).closest('form'))

    expect(modal.getByDisplayValue('Meeting notes')).toBeInTheDocument()
    expect(modal.getByLabelText('Template content')).toHaveValue('# Notes')
    fireEvent.change(modal.getByDisplayValue('Meeting notes'), { target: { value: 'Standup' } })
    fireEvent.change(modal.getByDisplayValue('Weekly sync'), { target: { value: 'Daily' } })
    fireEvent.change(modal.getByLabelText('Template content'), { target: { value: '# Standup' } })
    fireEvent.click(modal.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/templates/1', { name: 'Standup', description: 'Daily', content_md: '# Standup' }),
    )
    await waitFor(() => expect(card().queryByText('Edit Template')).not.toBeInTheDocument())
    expect(getCalls('/templates')).toHaveLength(2)
  })

  it('requires content when editing', async () => {
    await renderAdmin()
    fireEvent.click(row('Bare').getByRole('button', { name: 'Edit' }))
    const modal = within(card().getByRole('heading', { name: 'Edit Template' }).closest('form'))
    fireEvent.change(modal.getByLabelText('Template content'), { target: { value: '' } })
    fireEvent.click(modal.getByRole('button', { name: 'Save' }))
    expect(modal.getByText('Content is required')).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })

  it.each([
    [apiError('Name clash'), 'Name clash'],
    [new Error('x'), 'Failed to update template'],
  ])('shows save failures and can cancel the modal (%#)', async (err, message) => {
    api.put.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('Meeting notes').getByRole('button', { name: 'Edit' }))
    const modal = within(card().getByRole('heading', { name: 'Edit Template' }).closest('form'))
    fireEvent.click(modal.getByRole('button', { name: 'Save' }))
    expect(await modal.findByText(message)).toBeInTheDocument()

    fireEvent.click(modal.getByRole('button', { name: 'Cancel' }))
    expect(card().queryByText('Edit Template')).not.toBeInTheDocument()
  })

  it('deletes a template after confirmation', async () => {
    await renderAdmin()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('Bare').getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalledWith('Delete this template?')
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(row('Bare').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/templates/2'))
    await waitFor(() => expect(getCalls('/templates')).toHaveLength(2))
  })

  it.each([
    [apiError('Template in use'), 'Template in use'],
    [new Error('x'), 'Failed to delete template'],
  ])('alerts when deleting fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('Bare').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('treats an empty reload response as no templates', async () => {
    let calls = 0
    getRoutes['/templates'] = () => Promise.resolve({ data: ++calls === 1 ? templates : null })
    await renderAdmin()
    fireEvent.click(row('Bare').getByRole('button', { name: 'Delete' }))
    expect(await card().findByText('No templates yet.')).toBeInTheDocument()
  })

  it('ignores a failing reload', async () => {
    let calls = 0
    getRoutes['/templates'] = () => (++calls === 1 ? Promise.resolve({ data: templates }) : Promise.reject(new Error('down')))
    await renderAdmin()
    fireEvent.click(row('Bare').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(calls).toBe(2))
    expect(card().getByText('Bare')).toBeInTheDocument()
  })
})
