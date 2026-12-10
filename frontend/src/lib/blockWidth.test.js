import { describe, it, expect, afterEach } from 'vitest'
import { soleImage, naturalWidth, outgrowsColumn, themeHasMargin } from './blockWidth'

afterEach(() => { document.body.innerHTML = '' })

function el(html) {
  const host = document.createElement('div')
  host.className = 'markdown-viewer'
  host.innerHTML = html
  document.body.append(host)
  return host.firstElementChild
}

// jsdom 不載入圖片：直接指定圖的原始寬度
const withNatural = (img, width) => Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true })

describe('soleImage', () => {
  it('finds the image of a paragraph that holds only an image', () => {
    const p = el('<p><img src="a.png"></p>')
    expect(soleImage(p)).toBe(p.querySelector('img'))
  })

  it('finds a linked image and an image with a layout frame', () => {
    expect(soleImage(el('<p><a href="x"><img src="a.png"></a></p>'))?.tagName).toBe('IMG')
    expect(soleImage(el('<p><span class="jw-img jw-img--center"><span class="jw-img-box"><img src="a.png"></span></span></p>'))?.tagName).toBe('IMG')
  })

  it('finds the image in the editor, past its separators', () => {
    const p = el('<p class="is-object-only"><img class="ProseMirror-separator"><span class="jw-img-inline"><span class="jw-img-box"><img src="a.png"></span></span><img class="ProseMirror-separator"><br class="ProseMirror-trailingBreak"></p>')
    expect(soleImage(p)?.getAttribute('src')).toBe('a.png')
  })

  it('leaves out images with text beside them, wrapped, sized or turned images', () => {
    expect(soleImage(el('<p>text <img src="a.png"></p>'))).toBeNull()
    expect(soleImage(el('<p><img src="a.png"><img src="b.png"></p>'))).toBeNull()
    expect(soleImage(el('<p><span class="jw-img jw-img--wrap-right"><span class="jw-img-box"><img src="a.png"></span></span></p>'))).toBeNull()
    expect(soleImage(el('<p><span class="jw-img" style="--jw-img-width:40%"><span class="jw-img-box"><img src="a.png"></span></span></p>'))).toBeNull()
    expect(soleImage(el('<p><span class="jw-img jw-img--r90"><span class="jw-img-box"><img src="a.png"></span></span></p>'))).toBeNull()
    expect(soleImage(el('<p>just text</p>'))).toBeNull()
  })
})

describe('naturalWidth', () => {
  it('is the picture width plus the frames around it', () => {
    const p = el('<p><span class="jw-img" style="padding: 0 8px"><span class="jw-img-box"><img src="a.png" style="padding: 0 4px"></span></span></p>')
    withNatural(p.querySelector('img'), 1400)
    expect(naturalWidth(p)).toBe(1400 + 8 + 16)
  })

  it('is 0 for an image that has not loaded yet', () => {
    const p = el('<p><img src="a.png"></p>')
    expect(naturalWidth(p)).toBe(0)
  })

  it('reads a diagram from its SVG viewBox plus the block padding', () => {
    const block = el('<div class="mermaid-block" style="padding: 0 20px; border: 1px solid"><svg viewBox="0 0 1100 70"></svg></div>')
    expect(naturalWidth(block)).toBe(1100 + 40 + 2)
    const mindmap = el('<div class="mindmap-block" style="padding: 0 10px"><div class="mindmap-container"><div><svg viewBox="0 0 900 200" width="900"></svg></div></div></div>')
    expect(naturalWidth(mindmap)).toBe(900 + 20)
  })

  it('is 0 for a diagram that has not been drawn', () => {
    expect(naturalWidth(el('<div class="mermaid-block"><pre class="mermaid-loading">Loading</pre></div>'))).toBe(0)
  })

  it('is 0 for blocks it does not measure', () => {
    expect(naturalWidth(el('<p>text</p>'))).toBe(0)
    expect(naturalWidth(el('<ul><li>x</li></ul>'))).toBe(0)
  })
})

describe('themeHasMargin', () => {
  it('is true only where the theme defines a margin', () => {
    const root = el('<div></div>')
    expect(themeHasMargin(root)).toBe(false)
    root.style.setProperty('--sidenote-width', '11.5rem')
    expect(themeHasMargin(root)).toBe(true)
  })
})

describe('outgrowsColumn', () => {
  it('is false up to 15% over the column, where scaling down is barely visible', () => {
    expect(outgrowsColumn(690, 600)).toBe(false)
    expect(outgrowsColumn(691, 600)).toBe(true)
    expect(outgrowsColumn(0, 600)).toBe(false)
  })
})
