import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MarkdownViewer from './MarkdownViewer'

vi.mock('../../api/client', () => ({ default: { get: vi.fn() } }))
vi.mock('../../lib/codeHighlight', () => ({ highlightCodeElement: vi.fn(() => Promise.resolve()) }))
vi.mock('../../lib/mermaidBootstrap', () => ({ ensureMermaid: vi.fn(() => ({ render: vi.fn() })) }))

const CONTENT = 'The default port 8080 is used.\n\nRestart with care.'
const portThread = { id: 1, anchor: { quote: 'port 8080', prefix: 'The default ', suffix: ' is used.' } }
const restartThread = { id: 2, anchor: { quote: 'Restart', prefix: '', suffix: ' with care.' } }

function renderViewer(props) {
  return render(
    <MemoryRouter>
      <MarkdownViewer content={CONTENT} {...props} />
    </MemoryRouter>,
  )
}

const markFor = (container, id) => container.querySelector(`mark[data-comment-thread="${id}"]`)

function selectText(container, text) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const at = node.data.indexOf(text)
    if (at >= 0) {
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + text.length)
      const sel = document.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      return
    }
  }
  throw new Error(`no ${text}`)
}

describe('MarkdownViewer inline comment anchors', () => {
  beforeEach(() => {
    Range.prototype.getBoundingClientRect = () => ({ top: 100, bottom: 120, left: 40, right: 140, width: 100, height: 20 })
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    document.getSelection().removeAllRanges()
    delete Range.prototype.getBoundingClientRect
  })

  it('marks each quote and reports which were found', async () => {
    const onAnnotationsPlaced = vi.fn()
    const missing = { id: 3, anchor: { quote: 'gone', prefix: '', suffix: '' } }
    const { container } = renderViewer({ annotations: [portThread, missing], onAnnotationsPlaced })
    await waitFor(() => expect(onAnnotationsPlaced).toHaveBeenLastCalledWith([1]))
    expect(markFor(container, 1)).toHaveTextContent('port 8080')
  })

  it('moves the marks when the threads change', async () => {
    const onAnnotationsPlaced = vi.fn()
    const { container, rerender } = renderViewer({ annotations: [portThread], onAnnotationsPlaced })
    await waitFor(() => expect(markFor(container, 1)).not.toBeNull())
    rerender(
      <MemoryRouter>
        <MarkdownViewer content={CONTENT} annotations={[restartThread]} onAnnotationsPlaced={onAnnotationsPlaced} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(markFor(container, 2)).not.toBeNull())
    expect(markFor(container, 1)).toBeNull()
  })

  it('opens the thread when a mark is clicked or activated by keyboard', async () => {
    const onAnnotationClick = vi.fn()
    const { container } = renderViewer({ annotations: [portThread], onAnnotationClick })
    await waitFor(() => expect(markFor(container, 1)).not.toBeNull())
    fireEvent.click(markFor(container, 1))
    expect(onAnnotationClick).toHaveBeenCalledWith(1)
    fireEvent.keyDown(markFor(container, 1), { key: 'Enter' })
    expect(onAnnotationClick).toHaveBeenCalledTimes(2)
  })

  it('highlights the active thread’s mark', async () => {
    const { container } = renderViewer({ annotations: [portThread, restartThread], activeAnnotationId: 2 })
    await waitFor(() => expect(markFor(container, 2)).toHaveClass('is-active'))
    expect(markFor(container, 1)).not.toHaveClass('is-active')
  })

  it('scrolls to a mark when asked', async () => {
    const { container, rerender } = renderViewer({ annotations: [portThread] })
    await waitFor(() => expect(markFor(container, 1)).not.toBeNull())
    rerender(
      <MemoryRouter>
        <MarkdownViewer content={CONTENT} annotations={[portThread]} focusAnnotation={{ id: 1, target: 'quote' }} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(markFor(container, 1).scrollIntoView).toHaveBeenCalled())
    expect(markFor(container, 1)).toHaveClass('is-flashing')
  })

  it('reports a commentable selection with where it is on screen', async () => {
    const onQuoteSelect = vi.fn()
    const { container } = renderViewer({ onQuoteSelect })
    selectText(container, 'port 8080')
    await waitFor(() => expect(onQuoteSelect).toHaveBeenCalledWith(expect.objectContaining({
      anchor: expect.objectContaining({ quote: 'port 8080' }),
      rect: expect.objectContaining({ top: 100, left: 40 }),
    })))
  })

  it('clears the selection report when the selection collapses', async () => {
    const onQuoteSelect = vi.fn()
    const { container } = renderViewer({ onQuoteSelect })
    selectText(container, 'port 8080')
    await waitFor(() => expect(onQuoteSelect).toHaveBeenCalledWith(expect.objectContaining({ anchor: expect.anything() })))
    document.getSelection().removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    await waitFor(() => expect(onQuoteSelect).toHaveBeenLastCalledWith(null))
  })

})
