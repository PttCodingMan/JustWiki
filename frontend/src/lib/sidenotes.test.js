import { describe, it, expect, afterEach, vi } from 'vitest'
import { layoutSidenotes } from './sidenotes'

// 區塊不縮小時要多寬：在測試裡直接指定（jsdom 不載入圖片、不畫 SVG）
const natural = vi.hoisted(() => new Map())
// 頁邊放不放得出來看頁框的寬度，jsdom 量不到：這裡只看主題有沒有頁邊
vi.mock('./blockWidth', async (importOriginal) => ({
  ...(await importOriginal()),
  naturalWidth: (block) => natural.get(block.id) ?? 0,
  marginAvailable: (root) => root.style.getPropertyValue('--sidenote-width') !== '',
}))

// jsdom has no layout: give each element a fixed box and say which notes are
// in the margin (position: absolute), as index.css would on a wide screen.
function setup(html, { boxes, absolute = true, margin = true }) {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  // 筆記本主題才有頁邊；正文欄 600px
  if (margin) root.style.setProperty('--sidenote-width', '11.5rem')
  Object.defineProperty(root, 'clientWidth', { value: 600 })
  root.getBoundingClientRect = () => ({ top: 0, bottom: 2000 })
  for (const [sel, [top, bottom]] of Object.entries(boxes)) {
    root.querySelector(sel).getBoundingClientRect = () => ({ top, bottom })
  }
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el) =>
    el.classList?.contains('sidenote') ? { position: absolute ? 'absolute' : 'static' } : real(el),
  )
  return root
}

const shift = (el) => el.style.getPropertyValue('--sidenote-shift')

afterEach(() => {
  vi.restoreAllMocks()
  natural.clear()
  document.body.innerHTML = ''
})

describe('layoutSidenotes', () => {
  it('pushes a note down below the one before it', () => {
    const root = setup(
      '<p><span class="sidenote" id="a"></span><span class="sidenote" id="b"></span></p>',
      { boxes: { '#a': [100, 160], '#b': [120, 150] } },
    )
    layoutSidenotes(root)
    expect(shift(root.querySelector('#a'))).toBe('')
    expect(shift(root.querySelector('#b'))).toBe('50px') // 160 + 10 gap - 120
  })

  it('widens only blocks too wide for the column and keeps notes clear of them', () => {
    const root = setup(
      '<p><span class="sidenote" id="n"></span></p>' +
        '<div class="code-block" id="wide"><pre></pre></div>' +
        '<div class="table-wrap" id="narrow"></div>',
      { boxes: { '#n': [100, 140], '#wide': [120, 300], '#narrow': [400, 500] } },
    )
    natural.set('wide', 900).set('narrow', 500)
    layoutSidenotes(root)
    expect(root.querySelector('#wide').classList.contains('is-wide')).toBe(true)
    expect(root.querySelector('#narrow').classList.contains('is-wide')).toBe(false)
    expect(shift(root.querySelector('#n'))).toBe('210px') // 300 + 10 - 100
  })

  it('clears earlier shifts when the notes leave the margin', () => {
    const root = setup(
      '<p><span class="sidenote" id="n" style="--sidenote-shift: 40px"></span></p>' +
        '<div class="table-wrap is-wide" id="t"></div>',
      { boxes: { '#n': [0, 10], '#t': [0, 10] }, absolute: false },
    )
    layoutSidenotes(root)
    expect(shift(root.querySelector('#n'))).toBe('')
    expect(root.querySelector('#t').classList.contains('is-wide')).toBe(false)
  })

  it('marks a code block even a little too wide, on a page without notes', () => {
    const root = setup('<p>text</p><div class="code-block" id="code"><pre></pre></div>', { boxes: { '#code': [0, 10] } })
    natural.set('code', 620)
    layoutSidenotes(root)
    expect(root.querySelector('#code').classList.contains('is-wide')).toBe(true)
  })

  it('marks images, diagrams and tables whose natural width is well over the column', () => {
    const root = setup(
      '<p id="img"><img></p><p id="small"><img></p>' +
        '<div class="mermaid-block" id="mermaid"></div><div class="mindmap-block" id="mindmap"></div>' +
        '<div class="table-wrap" id="table"></div><div class="table-wrap" id="fits"></div><p id="text">text</p>',
      { boxes: {} },
    )
    natural.set('img', 1400).set('small', 300).set('mermaid', 1100).set('mindmap', 700).set('table', 900).set('fits', 600)
    layoutSidenotes(root)
    const wide = [...root.querySelectorAll('.is-wide')].map((el) => el.id)
    expect(wide).toEqual(['img', 'mermaid', 'mindmap', 'table'])
  })

  it('keeps blocks only a little wider than the column in it, to be scaled down', () => {
    const root = setup('<p id="img"><img></p><div class="mermaid-block" id="mermaid"></div>', { boxes: {} })
    natural.set('img', 680).set('mermaid', 690)
    layoutSidenotes(root)
    expect(root.querySelectorAll('.is-wide')).toHaveLength(0)
  })

  it('leaves the classes alone when nothing changed, so the page is not laid out again', () => {
    const root = setup('<p id="img"><img></p><div class="code-block" id="code"><pre></pre></div><p id="text">text</p>', { boxes: {} })
    natural.set('img', 1400).set('code', 900)
    layoutSidenotes(root)
    const classWrites = new MutationObserver(() => {})
    classWrites.observe(root, { attributes: true, subtree: true, attributeFilter: ['class'] })
    layoutSidenotes(root)
    expect(classWrites.takeRecords()).toEqual([])
    expect([...root.querySelectorAll('.is-wide')].map((el) => el.id)).toEqual(['img', 'code'])
  })

  it('marks nothing in a theme without a margin', () => {
    const root = setup('<p id="img"><img></p><div class="code-block is-wide" id="code"><pre></pre></div>', { boxes: {}, margin: false })
    natural.set('img', 1400).set('code', 900)
    layoutSidenotes(root)
    expect(root.querySelectorAll('.is-wide')).toHaveLength(0)
  })

  it('leaves block classes to a caller that marks the wide blocks itself, and keeps notes clear of them', () => {
    const root = setup(
      '<p><span class="sidenote" id="n"></span></p>' +
        '<pre class="has-caret" id="marked"></pre>' +
        '<div class="table-wrap" id="other"></div>',
      { boxes: { '#n': [100, 140], '#marked': [120, 300], '#other': [400, 500] } },
    )
    natural.set('other', 900)
    // 編輯器裡任何一次 class 寫入（即使值沒變）都會讓 ProseMirror 重畫區塊
    const classWrites = new MutationObserver(() => {})
    classWrites.observe(root, { attributes: true, subtree: true, attributeFilter: ['class'] })
    layoutSidenotes(root, { wide: [root.querySelector('#marked')] })
    expect(classWrites.takeRecords()).toEqual([])
    expect(shift(root.querySelector('#n'))).toBe('210px') // 300 + 10 - 100
  })

  it('ignores notes inside transcluded pages', () => {
    const root = setup(
      '<p><span class="sidenote" id="a"></span></p>' +
        '<div class="transclusion"><p><span class="sidenote" id="t"></span></p></div>',
      { boxes: { '#a': [100, 160], '#t': [110, 150] } },
    )
    layoutSidenotes(root)
    expect(shift(root.querySelector('#t'))).toBe('')
  })
})
