import { describe, it, expect, vi, afterEach } from 'vitest'
import { holdScroll, readReadingAnchor, scrollToReadingAnchor } from './scrollPosition'

// jsdom 不排版，用固定的位置模擬 <main> 捲動容器與其中的正文；
// 每段的 top 是它在捲動內容裡的位置，rect 會隨 scrollTop 位移，跟瀏覽器一樣。
const VIEW_TOP = 40

function layout({ scrollTop = 0, bodyTop, blocks }) {
  const main = document.createElement('main')
  const body = document.createElement('div')
  body.setAttribute('data-reading-body', '')
  main.appendChild(body)
  main.scrollTop = scrollTop
  main.getBoundingClientRect = () => ({ top: VIEW_TOP })
  body.getBoundingClientRect = () => ({ top: VIEW_TOP + bodyTop - main.scrollTop })
  for (const [text, top, height = 30] of blocks) {
    const p = document.createElement('p')
    p.textContent = text
    p.getBoundingClientRect = () => {
      const y = VIEW_TOP + top - main.scrollTop
      return { top: y, bottom: y + height }
    }
    body.appendChild(p)
  }
  document.body.appendChild(main)
  return { main, body }
}

const topOnScreen = (body, text) =>
  [...body.querySelectorAll('p')].find((p) => p.textContent === text).getBoundingClientRect().top - VIEW_TOP

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('reading position between the page view and the editor', () => {
  it('puts the paragraph that was at the top of the screen back at the same height, even when the text above it is taller on the other side', () => {
    const view = layout({ scrollTop: 1000, bodyTop: 300, blocks: [['Intro', 300], ['Table', 400, 500], ['Read here', 1015], ['Below', 1100]] })
    const anchor = readReadingAnchor()
    const before = topOnScreen(view.body, 'Read here')
    view.main.remove()

    // 編輯器裡同一張表高了 12px
    const edit = layout({ scrollTop: 0, bodyTop: 300, blocks: [['Intro', 300], ['Table', 400, 512], ['Read here', 1027], ['Below', 1112]] })
    scrollToReadingAnchor(edit.body, anchor)
    expect(topOnScreen(edit.body, 'Read here')).toBe(before)
  })

  it('tells repeated paragraphs apart by their order', () => {
    const view = layout({ scrollTop: 700, bodyTop: 100, blocks: [['Rendered:', 200], ['Rendered:', 710], ['Tail', 900]] })
    const anchor = readReadingAnchor()
    view.main.remove()

    const edit = layout({ scrollTop: 0, bodyTop: 100, blocks: [['Rendered:', 220], ['Rendered:', 760], ['Tail', 950]] })
    scrollToReadingAnchor(edit.body, anchor)
    expect(edit.main.scrollTop).toBe(750)
  })

  it('aligns on the next paragraph when the one at the top has no counterpart', () => {
    const view = layout({ scrollTop: 500, bodyTop: 100, blocks: [['Tip text', 495], ['After the tip', 600]] })
    const anchor = readReadingAnchor()
    view.main.remove()

    // 提示框的段落在編輯器裡多了 `:::tip` 標記，文字對不上
    const edit = layout({ scrollTop: 0, bodyTop: 100, blocks: [[':::tip Tip text', 495], ['After the tip', 640]] })
    scrollToReadingAnchor(edit.body, anchor)
    expect(topOnScreen(edit.body, 'After the tip')).toBe(100)
  })

  it('keeps the header where it was while the reader has not reached the text', () => {
    const view = layout({ scrollTop: 120, bodyTop: 300, blocks: [['Intro', 300]] })
    const anchor = readReadingAnchor()
    view.main.remove()

    const edit = layout({ scrollTop: 0, bodyTop: 300, blocks: [['Intro', 300]] })
    scrollToReadingAnchor(edit.body, anchor)
    expect(edit.main.scrollTop).toBe(120)
  })
})

describe('holdScroll', () => {
  it('re-aligns when the page entrance animation ends, until the reader scrolls', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const realign = vi.fn()
    const release = holdScroll(document.createElement('div'), realign)

    window.dispatchEvent(new Event('animationend'))
    expect(realign).toHaveBeenCalledTimes(2)

    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('animationend'))
    expect(realign).toHaveBeenCalledTimes(2)
    release()
  })

  it('re-aligns before the next frame when the text is swapped without changing size', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const root = document.createElement('div')
    root.appendChild(document.createElement('p'))
    const realign = vi.fn()
    const release = holdScroll(root, realign)

    root.replaceChildren(document.createElement('p'))
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
    expect(realign).toHaveBeenCalledTimes(2)
    release()
  })
})
