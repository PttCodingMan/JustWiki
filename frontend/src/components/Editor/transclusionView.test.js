import { describe, it, expect, afterEach, vi } from 'vitest'
import { makeEditor } from './__tests__/milkdownTestUtils'
import { wikilink } from './wikilink'
import { transclusionView } from './transclusionView'
import api from '../../api/client'

vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }))

let env
afterEach(async () => {
  await env?.destroy()
  env = null
  vi.mocked(api.get).mockReset()
})

async function editorWith(markdown) {
  env = await makeEditor(markdown, [wikilink, transclusionView].flat())
  return env
}

describe('embedded pages in the editor', () => {
  it('draws the page’s embed box with the embedded page in it', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { content_md: '**Shortcut** list' } })
    const { view } = await editorWith('Before\n\n![[keys|Keyboard]]\n\nAfter')
    const box = view.dom.querySelector('.transclusion')
    expect(box).not.toBeNull()
    expect(box.querySelector('.transclusion-header').textContent).toContain('Keyboard')
    await vi.waitFor(() => expect(box.querySelector('.transclusion-content strong')?.textContent).toBe('Shortcut'))
    expect(api.get).toHaveBeenCalledWith('/pages/keys')
  })

  it('shows the same message as the page when the embedded page is missing', async () => {
    vi.mocked(api.get).mockRejectedValue({ response: { status: 404 } })
    const { view } = await editorWith('![[gone]]')
    await vi.waitFor(() => expect(view.dom.querySelector('.transclusion-content').textContent).toBe('Page not found'))
  })

  it('keeps an ordinary page link a link', async () => {
    const { view } = await editorWith('See [[keys]] here')
    expect(view.dom.querySelector('.transclusion')).toBeNull()
    expect(view.dom.querySelector('a.wikilink-node')).not.toBeNull()
  })

  it('does not change the markdown', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { content_md: 'x' } })
    const { serialize } = await editorWith('![[keys|Keyboard]]')
    expect(serialize().trim()).toBe('![[keys|Keyboard]]')
  })
})
