import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import MarkdownViewer from './MarkdownViewer'

const content = '# 總覽\n\n說明\n\n## 安裝 步驟\n\n內容\n\n## Usage\n\n內容'

function HashLink({ to }) {
  const navigate = useNavigate()
  return <button onClick={() => navigate({ hash: to }, { replace: true })}>go {to}</button>
}

function renderAt(entry, extra = null) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MarkdownViewer content={content} />
      {extra}
    </MemoryRouter>,
  )
}

describe('MarkdownViewer URL hash', () => {
  let scrolled
  let resizeObservers

  beforeEach(() => {
    scrolled = []
    resizeObservers = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb) {
        this.cb = cb
        this.disconnected = false
        resizeObservers.push(this)
      }
      resize() { if (!this.disconnected) this.cb() }
      observe() {}
      disconnect() { this.disconnected = true }
    })
    // jsdom doesn't implement scrollIntoView.
    Element.prototype.scrollIntoView = function (opts) {
      scrolled.push({ id: this.id, opts })
    }
  })

  afterEach(() => {
    delete Element.prototype.scrollIntoView
    vi.unstubAllGlobals()
  })

  it('jumps to the heading named by the hash once the page renders', async () => {
    renderAt('/page/abc#安裝-步驟')
    await waitFor(() => expect(scrolled).toEqual([{ id: '安裝-步驟', opts: { block: 'start' } }]))
  })

  it('accepts a percent-encoded CJK hash', async () => {
    renderAt(`/page/abc#${encodeURIComponent('安裝-步驟')}`)
    await waitFor(() => expect(scrolled.map((s) => s.id)).toEqual(['安裝-步驟']))
  })

  it('stays put when the hash matches no heading', async () => {
    renderAt('/page/abc#已改名的標題')
    renderAt('/page/abc#%E5%')
    await screen.findAllByText('總覽')
    expect(scrolled).toEqual([])
  })

  it('jumps once fetched content containing the heading arrives', async () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={['/page/abc#usage']}>
        <MarkdownViewer content="" />
      </MemoryRouter>,
    )
    expect(scrolled).toEqual([])
    rerender(
      <MemoryRouter initialEntries={['/page/abc#usage']}>
        <MarkdownViewer content={content} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(scrolled.map((s) => s.id)).toContain('usage'))
  })

  it('holds the heading in place while content above it settles, until the reader scrolls', async () => {
    renderAt('/page/abc#usage')
    await waitFor(() => expect(scrolled).toHaveLength(1))
    const [observer] = resizeObservers
    observer.resize()
    expect(scrolled.map((s) => s.id)).toEqual(['usage', 'usage'])
    fireEvent.wheel(window)
    observer.resize()
    expect(scrolled).toHaveLength(2)
    expect(observer.disconnected).toBe(true)
  })

  it.each([
    ['a key press', () => fireEvent.keyDown(window, { key: 'ArrowDown' })],
    ['a touch', () => fireEvent.touchStart(window)],
    ['a pointer press', () => fireEvent.pointerDown(window)],
  ])('lets go of the heading on %s', async (_name, act) => {
    renderAt('/page/abc#usage')
    await waitFor(() => expect(resizeObservers).toHaveLength(1))
    act()
    expect(resizeObservers[0].disconnected).toBe(true)
  })

  it('lets go of the heading when the viewer unmounts', async () => {
    const { unmount } = renderAt('/page/abc#usage')
    await waitFor(() => expect(resizeObservers).toHaveLength(1))
    unmount()
    expect(resizeObservers[0].disconnected).toBe(true)
  })

  it('leaves later hash changes to whatever changed the hash', async () => {
    renderAt('/page/abc', <HashLink to="#usage" />)
    await screen.findByText('總覽')
    fireEvent.click(screen.getByRole('button', { name: 'go #usage' }))
    await screen.findByText('總覽')
    expect(scrolled).toEqual([])
  })
})
