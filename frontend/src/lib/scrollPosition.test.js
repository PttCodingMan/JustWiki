import { describe, it, expect, vi, afterEach } from 'vitest'
import { holdScroll, readBodyRatio, scrollToBodyRatio } from './scrollPosition'

// jsdom 不排版，用固定的位置模擬 <main> 捲動容器與其中的正文；
// bodyTop 是正文在捲動內容裡的位置，正文的 rect 會隨 scrollTop 位移，跟瀏覽器一樣。
function layout({ scrollTop, bodyTop, bodyHeight }) {
  const main = document.createElement('main')
  const body = document.createElement('div')
  main.appendChild(body)
  main.scrollTop = scrollTop
  main.getBoundingClientRect = () => ({ top: 40 })
  body.getBoundingClientRect = () => ({ top: 40 + bodyTop - main.scrollTop, height: bodyHeight })
  return { main, body }
}

describe('readBodyRatio', () => {
  it('reports how far into the body the top of the scroller is', () => {
    const { body } = layout({ scrollTop: 500, bodyTop: 300, bodyHeight: 800 })
    expect(readBodyRatio(body)).toBe(0.25)
  })

  it('reports 0 while the reader is still above the body', () => {
    const { body } = layout({ scrollTop: 100, bodyTop: 300, bodyHeight: 800 })
    expect(readBodyRatio(body)).toBe(0)
  })

  it('caps at 1 once the body has scrolled past', () => {
    const { body } = layout({ scrollTop: 2000, bodyTop: 300, bodyHeight: 800 })
    expect(readBodyRatio(body)).toBe(1)
  })
})

describe('scrollToBodyRatio', () => {
  it('scrolls so the same fraction of the body sits at the top', () => {
    const { main, body } = layout({ scrollTop: 0, bodyTop: 200, bodyHeight: 400 })
    scrollToBodyRatio(body, 0.25)
    expect(main.scrollTop).toBe(300)
    expect(readBodyRatio(body)).toBe(0.25)
  })

  it('goes back to the top of the page when the reader was above the body', () => {
    const { main, body } = layout({ scrollTop: 700, bodyTop: 200, bodyHeight: 400 })
    scrollToBodyRatio(body, 0)
    expect(main.scrollTop).toBe(0)
  })
})

describe('holdScroll', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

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
})
