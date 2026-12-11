import { describe, it, expect, afterEach, vi } from 'vitest'
import { TextSelection } from '@milkdown/kit/prose/state'
import { Slice } from '@milkdown/kit/prose/model'
import { imageUpload } from './imageUpload'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

const LABELS = {
  uploading: (name) => `Uploading ${name}…`,
  failed: (name, reason) => (reason ? `Could not upload ${name}: ${reason}` : `Could not upload ${name}.`),
  dismiss: 'Dismiss',
}

let env
let uploads
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editor(markdown = 'Before after') {
  uploads = []
  const upload = vi.fn((file) => new Promise((resolve, reject) => uploads.push({ file, resolve, reject })))
  env = await makeEditor(markdown, [imageUpload({ upload, labels: LABELS })])
  return { ...env, upload }
}

const png = (name = 'cat photo.png') => new File(['x'], name, { type: 'image/png' })
const transfer = (...files) => ({ files, getData: () => '' })
const settle = () => new Promise((r) => setTimeout(r, 0))

function paste(view, ...files) {
  const event = { clipboardData: transfer(...files), preventDefault: vi.fn() }
  return view.someProp('handlePaste', (f) => f(view, event, Slice.empty))
}

function drop(view, pos, ...files) {
  view.posAtCoords = () => (pos == null ? null : { pos, inside: -1 })
  const event = { dataTransfer: transfer(...files), clientX: 10, clientY: 10, preventDefault: vi.fn() }
  return { handled: view.someProp('handleDrop', (f) => f(view, event, Slice.empty, false)), event }
}

const caretAt = (view, pos) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
const images = (view) => findNodes(view.state.doc, 'image').map(({ node, pos }) => ({ pos, src: node.attrs.src, alt: node.attrs.alt }))

describe('image upload', () => {
  it('shows what is uploading where the image will go, then puts the image there', async () => {
    const { view, root } = await editor()
    caretAt(view, 8)
    expect(paste(view, png())).toBe(true)

    const placeholder = root.querySelector('.image-upload-placeholder')
    expect(placeholder.textContent).toBe('Uploading cat photo.png…')
    expect(placeholder.getAttribute('role')).toBe('status')
    expect(images(view)).toEqual([])

    uploads[0].resolve('/api/media/abc.png')
    await settle()
    expect(images(view)).toEqual([{ pos: 8, src: '/api/media/abc.png', alt: 'cat photo' }])
    expect(root.querySelector('.image-upload-placeholder')).toBeNull()
  })

  it('keeps the image at its place when text is typed before it during the upload', async () => {
    const { view } = await editor()
    caretAt(view, 8)
    paste(view, png())
    view.dispatch(view.state.tr.insertText('Well, ', 1))
    uploads[0].resolve('/api/media/abc.png')
    await settle()
    expect(images(view)[0].pos).toBe(14)
  })

  it('puts a dropped image where it was dropped', async () => {
    const { view, upload } = await editor()
    caretAt(view, 1)
    const { handled, event } = drop(view, 7, png('map.png'))
    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(upload).toHaveBeenCalledTimes(1)
    uploads[0].resolve('/api/media/map.png')
    await settle()
    expect(images(view)).toEqual([{ pos: 7, src: '/api/media/map.png', alt: 'map' }])
  })

  it.each([
    ['the first finishes first', [0, 1]],
    ['the last finishes first', [1, 0]],
  ])('keeps the images of one paste in file order when %s', async (_name, order) => {
    const { view, upload } = await editor()
    paste(view, png('a.png'), png('b.png'))
    expect(upload).toHaveBeenCalledTimes(2)
    for (const i of order) {
      uploads[i].resolve(`/${i}`)
      await settle()
    }
    expect(images(view).map((i) => i.alt)).toEqual(['a', 'b'])
  })

  it('says why an upload failed, in the text, until it is dismissed', async () => {
    const { view, root } = await editor()
    paste(view, png('huge.png'))
    uploads[0].reject({ response: { data: { detail: 'File too large (max 10 MB)' } } })
    await settle()

    expect(root.querySelector('.image-upload-placeholder')).toBeNull()
    const error = root.querySelector('.image-upload-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toContain('Could not upload huge.png: File too large (max 10 MB)')
    expect(images(view)).toEqual([])

    error.querySelector('button[aria-label="Dismiss"]').click()
    expect(root.querySelector('.image-upload-error')).toBeNull()
  })

  it('still reports a failure that comes without a reason', async () => {
    const { view, root } = await editor()
    paste(view, png('x.png'))
    uploads[0].reject(new Error('Network Error'))
    await settle()
    expect(root.querySelector('.image-upload-error').textContent).toContain('Could not upload x.png.')
  })

  it('leaves pastes and drops without image files to the editor', async () => {
    const { view, upload } = await editor()
    const text = new File(['x'], 'notes.txt', { type: 'text/plain' })
    expect(paste(view, text)).toBeFalsy()
    expect(paste(view)).toBeFalsy()
    expect(drop(view, 3, text).handled).toBeFalsy()
    expect(upload).not.toHaveBeenCalled()
  })

  it('lets the editor move an image dragged inside it instead of uploading a copy', async () => {
    const { view, upload } = await editor()
    // Chrome 拖動頁面上的圖片時，拖曳資料裡也附上那張圖的檔案
    view.dragging = { slice: Slice.empty, move: true }
    expect(drop(view, 3, png('moved.png')).handled).toBeFalsy()
    expect(upload).not.toHaveBeenCalled()
    view.dragging = null
  })

  it('pastes as text when the clipboard carries text along with a picture of it', async () => {
    const { view, upload } = await editor()
    const event = { clipboardData: { files: [png('cells.png')], getData: (type) => (type === 'text/plain' ? 'A\tB' : '') }, preventDefault: vi.fn() }
    expect(view.someProp('handlePaste', (f) => f(view, event, Slice.empty))).toBeFalsy()
    expect(upload).not.toHaveBeenCalled()
  })

  it('drops the result of an upload whose placeholder was deleted', async () => {
    const { view } = await editor()
    caretAt(view, 8)
    paste(view, png())
    view.dispatch(view.state.tr.delete(1, view.state.doc.content.size - 1))
    uploads[0].resolve('/api/media/abc.png')
    await settle()
    expect(images(view)).toEqual([])
  })
})
