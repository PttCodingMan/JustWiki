// 圖片排版屬性在編輯器裡的 markdown 讀寫、複製貼上與畫面呈現，跑在真的 headless Milkdown 上
import { describe, it, expect, vi } from 'vitest'
import { DOMParser as PMDOMParser, DOMSerializer } from '@milkdown/kit/prose/model'
import { imageLayout, setImageLayout } from './imageLayout'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

// jsdom 沒有 ResizeObserver；傾斜的外框在瀏覽器裡要靠它重新量尺寸
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

const LAYOUT_MD = 'Before ![Cat](/api/media/cat.png){.wrap-left width=40% rotate=90 tilt=-3} after'

function imageAttrs(env) {
  return findNodes(env.view.state.doc, 'image').map((n) => n.node.attrs)
}

describe('image layout in the editor', () => {
  it('reads layout attributes from markdown and writes them back unchanged', async () => {
    const env = await makeEditor(LAYOUT_MD, [imageLayout])
    expect(imageAttrs(env)).toEqual([
      { src: '/api/media/cat.png', alt: 'Cat', title: '', wrap: 'left', width: 40, rotate: 90, tilt: -3 },
    ])
    expect(env.serialize().trim()).toBe(LAYOUT_MD)
    await env.destroy()
  })

  it('leaves images without attributes and ordinary braces untouched', async () => {
    const env = await makeEditor('![Cat](/a.png) {see note}', [imageLayout])
    expect(imageAttrs(env)[0]).toMatchObject({ wrap: '', width: 0, rotate: 0, tilt: 0 })
    expect(env.serialize().trim()).toBe('![Cat](/a.png) {see note}')
    await env.destroy()
  })

  it('drops attributes outside the whitelist when saving', async () => {
    const env = await makeEditor('![x](/a.png){.wrap-right width=400% color=red}', [imageLayout])
    expect(env.serialize().trim()).toBe('![x](/a.png){.wrap-right}')
    await env.destroy()
  })

  it('shows the image inside a frame carrying its layout', async () => {
    const env = await makeEditor(LAYOUT_MD, [imageLayout])
    const wrapper = env.root.querySelector('.jw-img')
    expect(wrapper.className).toContain('jw-img--wrap-left')
    expect(wrapper.className).toContain('jw-img--r90')
    expect(wrapper.style.getPropertyValue('--jw-img-width')).toBe('40%')
    expect(wrapper.style.getPropertyValue('--jw-img-tilt')).toBe('-3deg')
    expect(wrapper.querySelector('.jw-img-box > img').getAttribute('src')).toBe('/api/media/cat.png')
    await env.destroy()
  })

  it('keeps the layout through copy and paste', async () => {
    const env = await makeEditor(LAYOUT_MD, [imageLayout])
    const image = findNodes(env.view.state.doc, 'image')[0].node
    const dom = document.createElement('div')
    dom.appendChild(DOMSerializer.fromSchema(env.schema).serializeNode(image))
    const pasted = PMDOMParser.fromSchema(env.schema).parse(dom)
    expect(findNodes(pasted, 'image')[0].node.attrs).toEqual(image.attrs)
    await env.destroy()
  })

  it('keeps a tilted frame fitted while it is tilted and lets go once it is straight', async () => {
    const observed = new Set()
    vi.stubGlobal('ResizeObserver', class {
      observe(el) { observed.add(el) }
      unobserve(el) { observed.delete(el) }
      disconnect() { observed.clear() }
    })
    try {
      const env = await makeEditor('![Cat](/a.png){.wrap-left width=40% tilt=30}', [imageLayout])
      const frame = env.root.querySelector('.jw-img')
      expect(observed.has(frame)).toBe(true)
      frame.style.setProperty('--jw-img-dx', '11.6px')
      setImageLayout(env.view, findNodes(env.view.state.doc, 'image')[0].pos, { tilt: 0 })
      expect(observed.has(frame)).toBe(false)
      expect(frame.style.getPropertyValue('--jw-img-dx')).toBe('')
      await env.destroy()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
