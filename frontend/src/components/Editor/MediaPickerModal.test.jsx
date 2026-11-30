import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))

import api from '../../api/client'
import MediaPickerModal from './MediaPickerModal'

const MEDIA = [
  { id: 1, url: '/media/a.png', original_name: 'diagram [v1].png', filename: 'a.png', mime_type: 'image/png', size_bytes: 2048 },
  { id: 2, url: '/media/b.pdf', original_name: 'spec.pdf', filename: 'b.pdf', mime_type: 'application/pdf', size_bytes: 10 },
  { id: 3, url: '/media/c.bin', original_name: 'blob', filename: 'zzz.bin', mime_type: null, size_bytes: 1 },
]

const DIAGRAMS = [
  { id: 7, name: 'Network', has_svg: true, reference_count: 2 },
  { id: 8, name: 'Flow', has_svg: false, reference_count: 0 },
]

function mockLists({ media = MEDIA, diagrams = DIAGRAMS } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/media') return Promise.resolve({ data: media })
    if (url === '/diagrams') return Promise.resolve({ data: diagrams })
    return Promise.reject(new Error('unexpected ' + url))
  })
}

function renderModal(props = {}) {
  const onClose = vi.fn()
  const onInsert = vi.fn()
  const utils = render(<MediaPickerModal open onClose={onClose} onInsert={onInsert} {...props} />)
  return { ...utils, onClose, onInsert }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('MediaPickerModal', () => {
  it('renders nothing while closed and does not fetch', () => {
    mockLists()
    const { container } = render(<MediaPickerModal open={false} onClose={() => {}} onInsert={() => {}} />)
    expect(container).toBeEmptyDOMElement()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('lists media and inserts image markdown with brackets stripped from the label', async () => {
    mockLists()
    const { onInsert, onClose } = renderModal()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    const btn = await screen.findByTitle('Insert diagram [v1].png')
    expect(screen.getByText('2.0 KB')).toBeInTheDocument()
    // Non-image files show their mime type, or a fallback label when unknown.
    expect(screen.getByText('application/pdf')).toBeInTheDocument()
    expect(screen.getByText('file')).toBeInTheDocument()
    fireEvent.click(btn)
    expect(onInsert).toHaveBeenCalledWith('![diagram v1.png](/media/a.png)')
    expect(onClose).toHaveBeenCalled()
  })

  it('inserts a plain link for non-image files', async () => {
    mockLists()
    const { onInsert } = renderModal()
    fireEvent.click(await screen.findByTitle('Insert spec.pdf'))
    expect(onInsert).toHaveBeenCalledWith('[spec.pdf](/media/b.pdf)')
  })

  it('filters media by original name or filename', async () => {
    mockLists()
    renderModal()
    await screen.findByTitle('Insert spec.pdf')
    const search = screen.getByPlaceholderText('Search by filename...')
    fireEvent.change(search, { target: { value: 'ZZZ' } })
    expect(screen.getByTitle('Insert blob')).toBeInTheDocument()
    expect(screen.queryByTitle('Insert spec.pdf')).toBeNull()
    fireEvent.change(search, { target: { value: 'nothing-like-this' } })
    expect(screen.getByText('No matches.')).toBeInTheDocument()
  })

  it('shows the empty state when there is no media', async () => {
    mockLists({ media: [] })
    renderModal()
    expect(await screen.findByText('No uploaded media yet.')).toBeInTheDocument()
  })

  it('treats a non-array media response as empty', async () => {
    api.get.mockResolvedValue({ data: { weird: true } })
    renderModal()
    expect(await screen.findByText('No uploaded media yet.')).toBeInTheDocument()
  })

  it('shows the server error detail when loading media fails', async () => {
    api.get.mockRejectedValue({ response: { data: { detail: 'nope' } } })
    renderModal()
    expect(await screen.findByText('nope')).toBeInTheDocument()
  })

  it('falls back to a generic message when loading media fails without detail', async () => {
    api.get.mockRejectedValue(new Error('boom'))
    renderModal()
    expect(await screen.findByText('Failed to load media library')).toBeInTheDocument()
  })

  it('switches to diagrams and inserts a drawio directive', async () => {
    mockLists()
    const { onInsert, onClose } = renderModal()
    await screen.findByTitle('Insert spec.pdf')
    fireEvent.click(screen.getByText('Diagrams'))
    const net = await screen.findByTitle('Insert ::drawio[7]')
    expect(screen.getByText('used by 2 pages')).toBeInTheDocument()
    expect(screen.getByText('unused')).toBeInTheDocument()
    expect(screen.getByText('no preview')).toBeInTheDocument()
    expect(screen.getByAltText('Network')).toHaveAttribute('src', '/api/diagrams/7/svg')
    // Upload is media-only
    expect(screen.queryByText('Upload new')).toBeNull()
    fireEvent.click(net)
    expect(onInsert).toHaveBeenCalledWith('::drawio[7]')
    expect(onClose).toHaveBeenCalled()
  })

  it('clicking the active tab again does not refetch', async () => {
    mockLists()
    renderModal()
    await screen.findByTitle('Insert spec.pdf')
    expect(api.get).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('Images & Files'))
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('filters diagrams by name and shows empty states', async () => {
    mockLists()
    renderModal()
    fireEvent.click(screen.getByText('Diagrams'))
    await screen.findByTitle('Insert ::drawio[8]')
    const search = screen.getByPlaceholderText('Search by diagram name...')
    fireEvent.change(search, { target: { value: 'flo' } })
    expect(screen.queryByTitle('Insert ::drawio[7]')).toBeNull()
    fireEvent.change(search, { target: { value: 'xyz' } })
    expect(screen.getByText('No matches.')).toBeInTheDocument()
  })

  it('shows the no-diagrams state', async () => {
    mockLists({ diagrams: [{ id: 9, has_svg: false, reference_count: 0 }] })
    renderModal()
    fireEvent.click(screen.getByText('Diagrams'))
    await screen.findByTitle('Insert ::drawio[9]')
    // A diagram with no name still matches nothing when searching
    fireEvent.change(screen.getByPlaceholderText('Search by diagram name...'), { target: { value: 'a' } })
    expect(screen.getByText('No matches.')).toBeInTheDocument()
  })

  it('shows the empty diagrams message', async () => {
    mockLists({ diagrams: 'bad' })
    renderModal()
    fireEvent.click(screen.getByText('Diagrams'))
    expect(await screen.findByText(/No diagrams yet/)).toBeInTheDocument()
  })

  it('reports diagram load errors', async () => {
    api.get.mockImplementation((url) =>
      url === '/media' ? Promise.resolve({ data: [] }) : Promise.reject(new Error('x')),
    )
    renderModal()
    await screen.findByText('No uploaded media yet.')
    fireEvent.click(screen.getByText('Diagrams'))
    expect(await screen.findByText('Failed to load diagrams')).toBeInTheDocument()
  })

  it('reports diagram load error detail', async () => {
    api.get.mockImplementation((url) =>
      url === '/media'
        ? Promise.resolve({ data: [] })
        : Promise.reject({ response: { data: { detail: 'denied' } } }),
    )
    renderModal()
    fireEvent.click(screen.getByText('Diagrams'))
    expect(await screen.findByText('denied')).toBeInTheDocument()
  })

  it('resets to the media tab when reopened', async () => {
    mockLists()
    const props = { onClose: () => {}, onInsert: () => {} }
    const { rerender } = render(<MediaPickerModal open {...props} />)
    fireEvent.click(screen.getByText('Diagrams'))
    await screen.findByTitle('Insert ::drawio[7]')
    rerender(<MediaPickerModal open={false} {...props} />)
    rerender(<MediaPickerModal open {...props} />)
    expect(await screen.findByTitle('Insert spec.pdf')).toBeInTheDocument()
  })

  it('closes on backdrop and close button but not on dialog clicks', async () => {
    mockLists()
    const { onClose, container } = renderModal()
    await screen.findByTitle('Insert spec.pdf')
    fireEvent.click(screen.getByText('Insert from Library'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(container.firstChild)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('uploads a new file, inserts it and closes', async () => {
    mockLists()
    let resolve
    api.post.mockReturnValue(new Promise((r) => { resolve = r }))
    const { onInsert, onClose, container } = renderModal()
    await screen.findByTitle('Insert spec.pdf')
    const input = container.querySelector('input[type="file"]')
    const clickSpy = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByText('Upload new'))
    expect(clickSpy).toHaveBeenCalled()
    const file = new File(['x'], 'pic.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(await screen.findByText('Uploading...')).toBeDisabled()
    resolve({ data: { url: '/media/new.png', original_name: 'pic.png', mime_type: 'image/png' } })
    await waitFor(() => expect(onInsert).toHaveBeenCalledWith('![pic.png](/media/new.png)'))
    expect(api.post.mock.calls[0][0]).toBe('/media/upload')
    expect(api.post.mock.calls[0][1].get('file')).toBe(file)
    expect(onClose).toHaveBeenCalled()
  })

  it('ignores a change event without a file', async () => {
    mockLists()
    const { container } = renderModal()
    await screen.findByTitle('Insert spec.pdf')
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [] } })
    expect(api.post).not.toHaveBeenCalled()
  })

  it('alerts with the server detail when upload fails', async () => {
    mockLists()
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    api.post.mockRejectedValueOnce({ response: { data: { detail: 'too big' } } })
    const { container, onInsert } = renderModal()
    await screen.findByTitle('Insert spec.pdf')
    const input = container.querySelector('input[type="file"]')
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.txt')] } })
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('too big'))
    api.post.mockRejectedValueOnce(new Error('net'))
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.txt')] } })
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Upload failed'))
    expect(onInsert).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByText('Upload new')).not.toBeDisabled())
    alertSpy.mockRestore()
  })
})
