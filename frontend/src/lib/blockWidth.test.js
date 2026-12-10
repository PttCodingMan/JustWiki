import { describe, it, expect, afterEach } from 'vitest'
import { soleImage, naturalWidth, outgrowsColumn, marginAvailable } from './blockWidth'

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

describe('table width', () => {
  // 每量一次就在頁面上放一份複本、排一次版
  const copiesAdded = (target, run) => {
    const seen = new MutationObserver(() => {})
    seen.observe(target, { childList: true })
    run()
    return seen.takeRecords().filter((r) => r.addedNodes.length).length
  }

  it('is measured once while its text and the font size stay the same', () => {
    const wrap = el('<div class="table-wrap"><table><tr><td>cell</td></tr></table></div>')
    const host = wrap.parentElement.parentElement
    expect(copiesAdded(host, () => { naturalWidth(wrap); naturalWidth(wrap) })).toBe(1)
    wrap.querySelector('td').textContent = 'changed'
    expect(copiesAdded(host, () => naturalWidth(wrap))).toBe(1)
  })
})

describe('marginAvailable', () => {
  // 寬螢幕的頁框：格線第一欄是正文欄，第二欄是 224px 的右欄，欄距 80px
  function framed(frameWidth, { grid = true, theme = true } = {}) {
    document.documentElement.style.fontSize = '16px'
    const frame = document.createElement('div')
    frame.className = 'page-frame--reading'
    if (grid) Object.assign(frame.style, { display: 'grid', gridTemplateColumns: '612px 224px', columnGap: '80px' })
    Object.defineProperty(frame, 'clientWidth', { value: frameWidth })
    const root = document.createElement('div')
    if (theme) root.style.setProperty('--sidenote-width', '11.5rem')
    frame.append(root)
    document.body.append(frame)
    return root
  }

  it('is true when the text column could take 48rem with the margin', () => {
    expect(marginAvailable(framed(80 + 224 + 768))).toBe(true)
  })

  it('is false when the frame leaves the text column less than 48rem', () => {
    expect(marginAvailable(framed(80 + 224 + 767))).toBe(false)
  })

  it('uses the whole frame when it is not a grid', () => {
    expect(marginAvailable(framed(800, { grid: false }))).toBe(true)
    expect(marginAvailable(framed(700, { grid: false }))).toBe(false)
  })

  it('is false in a theme without a margin', () => {
    expect(marginAvailable(framed(2000, { theme: false }))).toBe(false)
  })
})

describe('outgrowsColumn', () => {
  it('is false up to 15% over the column, where scaling down is barely visible', () => {
    expect(outgrowsColumn(690, 600)).toBe(false)
    expect(outgrowsColumn(691, 600)).toBe(true)
    expect(outgrowsColumn(0, 600)).toBe(false)
  })
})
