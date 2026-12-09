// Footnotes are written in the editor and read in the viewer as sidenotes, so
// opening and saving a page must keep the footnote syntax exactly.
import { describe, it, expect } from 'vitest'
import { gfm } from '@milkdown/kit/preset/gfm'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

describe('footnotes in the editor', () => {
  it('keeps references and definitions when a page round-trips', async () => {
    const md = '正文一句話[^note]，另一句[^2]。\n\n[^note]: 第一則註，有 **粗體**。\n\n[^2]: 第二則註。\n'
    const { view, serialize, destroy } = await makeEditor(md, [], { preset: [commonmark, gfm] })
    try {
      expect(findNodes(view.state.doc, 'footnote_reference')).toHaveLength(2)
      expect(findNodes(view.state.doc, 'footnote_definition')).toHaveLength(2)
      const out = serialize()
      expect(out).toContain('正文一句話[^note]，另一句[^2]。')
      expect(out).toContain('[^note]: 第一則註，有 **粗體**。')
      expect(out).toContain('[^2]: 第二則註。')
    } finally {
      await destroy()
    }
  })
})
