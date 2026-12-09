import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import i18n from '../../i18n'
import MarkdownViewer from './MarkdownViewer'
import api from '../../api/client'
import { highlightCodeElement } from '../../lib/codeHighlight'
import { ensureMermaid } from '../../lib/mermaidBootstrap'

// jsdom 沒有 ResizeObserver；傾斜的圖片載入後要靠它重新量外框
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

vi.mock('../../api/client', () => ({
  default: { get: vi.fn() },
}))

// Shiki is slow to load under jsdom and has its own tests.
vi.mock('../../lib/codeHighlight', () => ({
  highlightCodeElement: vi.fn(() => Promise.resolve()),
}))

const mermaidRender = vi.fn()
vi.mock('../../lib/mermaidBootstrap', () => ({
  ensureMermaid: vi.fn(() => ({ render: mermaidRender })),
}))

function Location() {
  return <div data-testid="loc">{useLocation().pathname}</div>
}

function renderViewer(props) {
  return render(
    <MemoryRouter initialEntries={['/page/start']}>
      <MarkdownViewer {...props} />
      <Location />
    </MemoryRouter>,
  )
}

describe('MarkdownViewer interactions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mermaidRender.mockResolvedValue({ svg: '<svg data-x="m"></svg>' })
  })

  describe('headings', () => {
    it('reports h1-h3 headings with ids to onHeadings', async () => {
      const onHeadings = vi.fn()
      renderViewer({ content: '# One\n\n## Two\n\n### Three\n\n#### Four', onHeadings })
      await waitFor(() => expect(onHeadings).toHaveBeenCalled())
      const items = onHeadings.mock.calls.at(-1)[0]
      expect(items.map((h) => [h.level, h.text])).toEqual([[1, 'One'], [2, 'Two'], [3, 'Three']])
      items.forEach((h) => expect(document.getElementById(h.id)).not.toBeNull())
    })

    it('leaves footnote numbers out of the TOC text', async () => {
      const onHeadings = vi.fn()
      renderViewer({ content: '## 安裝[^1]\n\n[^1]: 註', onHeadings })
      await waitFor(() => expect(onHeadings).toHaveBeenCalled())
      expect(onHeadings.mock.calls.at(-1)[0].map((h) => h.text)).toEqual(['安裝'])
    })
  })

  describe('footnotes', () => {
    it('renders sidenotes inside the size container that places them', () => {
      const { container } = renderViewer({ content: '正文[^a]\n\n[^a]: 邊注' })
      const viewer = container.querySelector('.markdown-frame > .markdown-viewer')
      expect(viewer).not.toBeNull()
      expect(viewer.querySelector('p .sidenote').textContent).toBe('1邊注')
      expect(viewer.querySelector('#fn1.has-sidenote')).not.toBeNull()
    })
  })

  describe('code blocks', () => {
    const originalClipboard = navigator.clipboard
    const originalExec = document.execCommand

    afterEach(async () => {
      Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true })
      document.execCommand = originalExec
      vi.useRealTimers()
      await act(() => i18n.changeLanguage('en'))
    })

    const copyBtn = () => screen.getByRole('button', { name: /copy code|copied/i })

    it('wraps code in a labelled block with a copy button', () => {
      const { container } = renderViewer({ content: '```js\nlet a = 1\n```' })
      const wrap = container.querySelector('.code-block')
      expect(wrap.dataset.lang).toBe('js')
      expect(wrap.querySelector('pre > code')).toHaveTextContent('let a = 1')
      expect(copyBtn()).toHaveAttribute('title', 'Copy code')
      expect(highlightCodeElement).toHaveBeenCalled()
    })

    it('leaves the language unset for an unlabelled fence', () => {
      const { container } = renderViewer({ content: '```\nplain\n```' })
      expect(container.querySelector('.code-block').dataset.lang).toBeUndefined()
    })

    it('logs and carries on when highlighting fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      highlightCodeElement.mockRejectedValueOnce(new Error('grammar'))
      renderViewer({ content: '```js\nx\n```' })
      await waitFor(() => expect(warn).toHaveBeenCalledWith('Code highlighting failed:', expect.any(Error)))
      expect(copyBtn()).toBeInTheDocument()
      warn.mockRestore()
    })

    it('copies with the Clipboard API and flips the label for a moment', async () => {
      const writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      vi.useFakeTimers({ shouldAdvanceTime: true })
      renderViewer({ content: '```js\nconst x = 1\n```' })
      const btn = copyBtn()
      fireEvent.click(btn)
      expect(writeText).toHaveBeenCalledWith('const x = 1\n')
      await waitFor(() => expect(btn).toHaveAttribute('aria-label', 'Copied'))
      expect(btn.dataset.copied).toBe('true')
      act(() => { vi.advanceTimersByTime(1700) })
      expect(btn).toHaveAttribute('aria-label', 'Copy code')
      expect(btn.dataset.copied).toBeUndefined()
    })

    it('falls back to execCommand when the Clipboard API is missing', () => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
      let copiedText
      document.execCommand = vi.fn(() => {
        copiedText = document.activeElement?.value ?? document.querySelector('textarea')?.value
        return true
      })
      renderViewer({ content: '```\nlegacy\n```' })
      const btn = copyBtn()
      fireEvent.click(btn)
      expect(document.execCommand).toHaveBeenCalledWith('copy')
      expect(copiedText).toBe('legacy\n')
      expect(document.querySelector('textarea')).toBeNull()
      expect(btn).toHaveAttribute('aria-label', 'Copied')
    })

    it('falls back to execCommand when the Clipboard API rejects, and stays quiet if that fails too', async () => {
      const writeText = vi.fn(() => Promise.reject(new Error('denied')))
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      document.execCommand = vi.fn(() => { throw new Error('unsupported') })
      renderViewer({ content: '```\nnope\n```' })
      const btn = copyBtn()
      fireEvent.click(btn)
      await waitFor(() => expect(document.execCommand).toHaveBeenCalled())
      expect(btn).toHaveAttribute('aria-label', 'Copy code')
      expect(btn.dataset.copied).toBeUndefined()
    })

    it('relabels existing copy buttons when the language changes', async () => {
      renderViewer({ content: '```\nx\n```' })
      const btn = copyBtn()
      await act(() => i18n.changeLanguage('ja'))
      expect(btn).toHaveAttribute('aria-label', 'コードをコピー')
      expect(btn.title).toBe('コードをコピー')
      expect(document.querySelectorAll('.code-copy')).toHaveLength(1)
    })

    it('does not relabel a button that is showing "Copied"', async () => {
      const writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      renderViewer({ content: '```\nx\n```' })
      const btn = copyBtn()
      fireEvent.click(btn)
      await waitFor(() => expect(btn.dataset.copied).toBe('true'))
      await act(() => i18n.changeLanguage('ja'))
      expect(btn).toHaveAttribute('aria-label', 'Copied')
    })
  })

  describe('links and images', () => {
    it('routes wikilink clicks through the router', () => {
      const { container } = renderViewer({ content: 'go [[target1|Target]]' })
      fireEvent.click(container.querySelector('a.wikilink'))
      expect(screen.getByTestId('loc')).toHaveTextContent('/page/target1')
    })

    it('opens an inline image in a lightbox and closes it by click or Escape', () => {
      const { container } = renderViewer({ content: '![A cat](/media/cat.png)' })
      fireEvent.click(container.querySelector('.markdown-viewer img'))
      const dialog = screen.getByRole('dialog', { name: 'A cat' })
      const big = dialog.querySelector('img')
      expect(big).toHaveAttribute('src', '/media/cat.png')
      // Clicking the image itself keeps the lightbox open.
      fireEvent.click(big)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      fireEvent.click(dialog)
      expect(screen.queryByRole('dialog')).toBeNull()

      fireEvent.click(container.querySelector('.markdown-viewer img'))
      fireEvent.keyDown(document, { key: 'Enter' })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('labels an image without alt text generically', () => {
      const { container } = renderViewer({ content: '![](/media/x.png)' })
      fireEvent.click(container.querySelector('.markdown-viewer img'))
      expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument()
    })

    it('keeps the layout frame through sanitizing and fits quarter-turned images once loaded', () => {
      const { container } = renderViewer({ content: '![Cat](/media/cat.png){.wrap-right width=40% rotate=270 tilt=2} text' })
      const frame = container.querySelector('.markdown-viewer .jw-img')
      expect(frame).toHaveClass('jw-img--wrap-right', 'jw-img--r270')
      expect(frame.style.getPropertyValue('--jw-img-width')).toBe('40%')
      expect(frame.style.getPropertyValue('--jw-img-tilt')).toBe('2deg')

      const img = frame.querySelector('img')
      Object.defineProperty(img, 'naturalWidth', { value: 600 })
      Object.defineProperty(img, 'naturalHeight', { value: 300 })
      fireEvent.load(img)
      expect(frame).toHaveClass('is-fitted')
      expect(frame.style.getPropertyValue('--jw-img-ratio')).toBe('2')
    })

    it('gives a steeply tilted image room and an outline for text to follow, and keeps it fitted on resize', () => {
      const observed = []
      const instances = []
      vi.stubGlobal('ResizeObserver', class {
        constructor(cb) { this.cb = cb; instances.push(this) }
        observe(el) { observed.push(el) }
        unobserve() {}
        disconnect() {}
      })
      try {
        const { container } = renderViewer({ content: '![Cat](/media/cat.png){.wrap-left width=40% tilt=30} text' })
        const frame = container.querySelector('.markdown-viewer .jw-img')
        Object.defineProperty(frame, 'offsetWidth', { value: 200, configurable: true })
        Object.defineProperty(frame, 'offsetHeight', { value: 100, configurable: true })
        Object.defineProperty(frame.parentElement, 'clientWidth', { value: 700 })
        fireEvent.load(frame.querySelector('img'))
        expect(frame.style.getPropertyValue('--jw-img-dx')).toBe('11.6px')
        expect(frame.style.getPropertyValue('--jw-img-shape')).toMatch(/^polygon\(/)
        expect(observed).toContain(frame)

        Object.defineProperty(frame, 'offsetWidth', { value: 100, configurable: true })
        Object.defineProperty(frame, 'offsetHeight', { value: 50, configurable: true })
        act(() => instances[0].cb([{ target: frame }]))
        expect(frame.style.getPropertyValue('--jw-img-dx')).toBe('5.8px')
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('shows a turned image upright-as-turned in the lightbox, without the tilt', () => {
      const { container } = renderViewer({ content: '![Cat](/media/cat.png){rotate=90 tilt=-4}' })
      fireEvent.click(container.querySelector('.markdown-viewer img'))
      const big = screen.getByRole('dialog', { name: 'Cat' }).querySelector('img')
      expect(big).toHaveClass('image-lightbox-image', 'is-r90')
      expect(big.getAttribute('style')).toBeNull()
    })

    it('does not open the lightbox for linked images', () => {
      const { container } = renderViewer({ content: '[![pic](/media/p.png)](#anchor)' })
      fireEvent.click(container.querySelector('.markdown-viewer img'))
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  describe('draw.io diagrams', () => {
    it('loads the cached SVG and opens it in a lightbox on click', async () => {
      api.get.mockResolvedValue({ data: { svg_cache: '<svg><rect width="1"/><script>bad()</script></svg>' } })
      const { container } = renderViewer({ content: '::drawio[5]' })
      await waitFor(() => expect(container.querySelector('.drawio-svg svg')).not.toBeNull())
      expect(api.get).toHaveBeenCalledWith('/diagrams/5')
      const block = container.querySelector('[data-diagram-id="5"]')
      expect(block).toHaveClass('drawio-clickable')
      expect(block.querySelector('script')).toBeNull()

      fireEvent.click(block.querySelector('rect'))
      const overlay = document.querySelector('.drawio-lightbox-overlay')
      expect(overlay.querySelector('svg rect')).not.toBeNull()
      fireEvent.click(overlay.querySelector('.drawio-lightbox-content'))
      expect(document.querySelector('.drawio-lightbox-overlay')).not.toBeNull()
      fireEvent.click(overlay)
      expect(document.querySelector('.drawio-lightbox-overlay')).toBeNull()

      fireEvent.click(block.querySelector('rect'))
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(document.querySelector('.drawio-lightbox-overlay')).toBeNull()
    })

    it('hands the diagram id to onDiagramClick when provided', async () => {
      api.get.mockResolvedValue({ data: { svg_cache: '<svg><rect/></svg>' } })
      const onDiagramClick = vi.fn()
      const { container } = renderViewer({ content: '::drawio[8]', onDiagramClick })
      await waitFor(() => expect(container.querySelector('.drawio-svg')).not.toBeNull())
      fireEvent.click(container.querySelector('[data-diagram-id="8"]'))
      expect(onDiagramClick).toHaveBeenCalledWith(8)
      expect(document.querySelector('.drawio-lightbox-overlay')).toBeNull()
    })

    it('does nothing when a diagram without a preview is clicked', async () => {
      api.get.mockResolvedValue({ data: { svg_cache: null } })
      const { container } = renderViewer({ content: '::drawio[6]' })
      await waitFor(() => expect(container).toHaveTextContent('Diagram #6 has no preview yet. Open it from the page editor and save it to create one.'))
      fireEvent.click(container.querySelector('[data-diagram-id="6"]'))
      expect(document.querySelector('.drawio-lightbox-overlay')).toBeNull()
    })

    it('shows a not-found placeholder when the diagram fails to load', async () => {
      api.get.mockRejectedValue(new Error('404'))
      const { container } = renderViewer({ content: '::drawio[7]' })
      await waitFor(() => expect(container).toHaveTextContent('Diagram #7 not found'))
      expect(container.querySelector('.drawio-error')).not.toBeNull()
    })
  })

  describe('mermaid', () => {
    it('renders the diagram SVG', async () => {
      const { container } = renderViewer({ content: '```mermaid\ngraph TD; A-->B\n```' })
      await waitFor(() => expect(container.querySelector('[data-mermaid] svg')).not.toBeNull())
      expect(ensureMermaid).toHaveBeenCalled()
      expect(mermaidRender).toHaveBeenCalledWith(expect.stringMatching(/^mermaid-/), 'graph TD; A-->B')
      // Mermaid blocks are not decorated as code blocks.
      expect(container.querySelector('.code-block')).toBeNull()
    })

    it('shows an escaped error when rendering fails', async () => {
      mermaidRender.mockRejectedValueOnce(new Error('Parse <error>'))
      const { container } = renderViewer({ content: '```mermaid\nnot a graph\n```' })
      await waitFor(() => expect(container.querySelector('pre.mermaid-error')).not.toBeNull())
      expect(container.querySelector('pre.mermaid-error').textContent).toBe('Mermaid error: Parse <error>')
      expect(container.querySelector('pre.mermaid-error error')).toBeNull()
    })

    it('falls back to "Unknown error" when the error has no message', async () => {
      mermaidRender.mockRejectedValueOnce({})
      const { container } = renderViewer({ content: '```mermaid\nx\n```' })
      await waitFor(() => expect(container).toHaveTextContent('Mermaid error: Unknown error'))
    })
  })

  it('keeps imperatively rendered content across unrelated re-renders', async () => {
    api.get.mockResolvedValue({ data: { svg_cache: '<svg><rect/></svg>' } })
    const ui = (extra) => (
      <MemoryRouter>
        <MarkdownViewer content="::drawio[1]" />
        <span>{extra}</span>
      </MemoryRouter>
    )
    const { container, rerender } = render(ui('a'))
    await waitFor(() => expect(container.querySelector('.drawio-svg')).not.toBeNull())
    rerender(ui('b'))
    expect(container.querySelector('.drawio-svg')).not.toBeNull()
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('renders empty content without crashing', () => {
    const { container } = renderViewer({ content: null })
    expect(container.querySelector('.markdown-viewer').innerHTML).toBe('')
  })
})
