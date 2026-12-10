import { describe, it, expect, afterEach, vi } from 'vitest'
import { layoutSidenotes } from './sidenotes'

// jsdom has no layout: give each element a fixed box and say which notes are
// in the margin (position: absolute), as index.css would on a wide screen.
function setup(html, { boxes, absolute = true, overflowing = [] }) {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  root.getBoundingClientRect = () => ({ top: 0, bottom: 2000 })
  for (const [sel, [top, bottom]] of Object.entries(boxes)) {
    root.querySelector(sel).getBoundingClientRect = () => ({ top, bottom })
  }
  for (const sel of overflowing) {
    const el = root.querySelector(sel)
    Object.defineProperty(el, 'scrollWidth', { value: 900 })
    Object.defineProperty(el, 'clientWidth', { value: 600 })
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

  it('widens only blocks that overflow the column and keeps notes clear of them', () => {
    const root = setup(
      '<p><span class="sidenote" id="n"></span></p>' +
        '<div class="code-block" id="wide"><pre></pre></div>' +
        '<div class="table-wrap" id="narrow"></div>',
      {
        boxes: { '#n': [100, 140], '#wide': [120, 300], '#narrow': [400, 500] },
        overflowing: ['#wide > pre'],
      },
    )
    layoutSidenotes(root)
    expect(root.querySelector('#wide').classList.contains('is-wide')).toBe(true)
    expect(root.querySelector('#narrow').classList.contains('is-wide')).toBe(false)
    expect(shift(root.querySelector('#n'))).toBe('210px') // 300 + 10 - 100
  })

  it('clears earlier shifts and wide blocks when the notes leave the margin', () => {
    const root = setup(
      '<p><span class="sidenote" id="n" style="--sidenote-shift: 40px"></span></p>' +
        '<div class="table-wrap is-wide" id="t"></div>',
      { boxes: { '#n': [0, 10], '#t': [0, 10] }, absolute: false },
    )
    layoutSidenotes(root)
    expect(shift(root.querySelector('#n'))).toBe('')
    expect(root.querySelector('#t').classList.contains('is-wide')).toBe(false)
  })

  it('leaves block classes to a caller that marks the wide blocks itself, and keeps notes clear of them', () => {
    const root = setup(
      '<p><span class="sidenote" id="n"></span></p>' +
        '<pre class="has-caret" id="marked"></pre>' +
        '<div class="table-wrap" id="other"></div>',
      {
        boxes: { '#n': [100, 140], '#marked': [120, 300], '#other': [400, 500] },
        overflowing: ['#other'],
      },
    )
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
