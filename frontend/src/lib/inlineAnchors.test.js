import { describe, it, expect, beforeEach } from 'vitest'
import { anchorFromRange, locateAnchor, placeAnchors, clearAnchors, MAX_QUOTE_LENGTH } from './inlineAnchors'

let root

function html(markup) {
  root.innerHTML = markup
  return root
}

/** A Range over the `from`..`to` characters of the first text node containing `text`. */
function rangeOver(text, from = 0, to = text.length) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const at = node.data.indexOf(text)
    if (at >= 0) {
      const range = document.createRange()
      range.setStart(node, at + from)
      range.setEnd(node, at + to)
      return range
    }
  }
  throw new Error(`no text node with ${text}`)
}

function rangeBetween(startText, endText) {
  const start = rangeOver(startText)
  const end = rangeOver(endText)
  const range = document.createRange()
  range.setStart(start.startContainer, start.startOffset)
  range.setEnd(end.endContainer, end.endOffset)
  return range
}

const marks = () => [...root.querySelectorAll('mark[data-comment-thread]')]

beforeEach(() => {
  root = document.createElement('div')
  document.body.replaceChildren(root)
})

describe('anchorFromRange', () => {
  it('captures the quote with context on each side', () => {
    html('<p>The default port 8080 is used by the server.</p>')
    const anchor = anchorFromRange(root, rangeOver('port 8080'))
    expect(anchor.quote).toBe('port 8080')
    expect(anchor.prefix.endsWith('The default ')).toBe(true)
    expect(anchor.suffix.startsWith(' is used')).toBe(true)
  })

  it('spans inline formatting', () => {
    html('<p>Run <code>make dev</code> to start <strong>both</strong> servers.</p>')
    const anchor = anchorFromRange(root, rangeBetween('Run', 'both'))
    expect(anchor.quote).toBe('Run make dev to start both')
  })

  it('trims surrounding whitespace from the selection', () => {
    html('<p>alpha beta gamma</p>')
    const anchor = anchorFromRange(root, rangeOver(' beta ', 0, 6))
    expect(anchor.quote).toBe('beta')
  })

  it('ignores a blank selection', () => {
    html('<p>alpha beta</p>')
    expect(anchorFromRange(root, rangeOver(' ', 0, 1))).toBeNull()
  })

  it('refuses selections that touch a code block', () => {
    html('<p>Before</p><pre><code>npm run build</code></pre><p>After</p>')
    expect(anchorFromRange(root, rangeOver('npm run'))).toBeNull()
    expect(anchorFromRange(root, rangeBetween('Before', 'After'))).toBeNull()
  })

  it('refuses selections inside an embedded page', () => {
    html('<p>Intro</p><div data-transclude="abc"><p>Embedded text</p></div>')
    expect(anchorFromRange(root, rangeOver('Embedded'))).toBeNull()
  })

  it('refuses selections inside diagrams and math', () => {
    html('<p>x</p><div data-mermaid="g"><span>node A</span></div><span class="katex">E=mc2</span>')
    expect(anchorFromRange(root, rangeOver('node A'))).toBeNull()
    expect(anchorFromRange(root, rangeOver('E=mc2'))).toBeNull()
  })

  it('refuses selections outside the root', () => {
    html('<p>inside</p>')
    const outside = document.createElement('p')
    outside.textContent = 'outside'
    document.body.append(outside)
    const range = document.createRange()
    range.selectNodeContents(outside)
    expect(anchorFromRange(root, range)).toBeNull()
  })

  it('refuses a quote longer than the limit', () => {
    html(`<p>${'a'.repeat(MAX_QUOTE_LENGTH + 1)}</p>`)
    const range = document.createRange()
    range.selectNodeContents(root.firstChild)
    expect(anchorFromRange(root, range)).toBeNull()
  })
})

describe('locateAnchor', () => {
  it('finds the quote again', () => {
    html('<p>The default port 8080 is used.</p>')
    const anchor = { quote: 'port 8080', prefix: 'The default ', suffix: ' is used.' }
    const range = locateAnchor(root, anchor)
    expect(range.toString()).toBe('port 8080')
  })

  it('picks the occurrence whose context matches', () => {
    html('<p>Use port 8080 for dev.</p><p>Never use port 8080 in production.</p>')
    const anchor = { quote: 'port 8080', prefix: 'Never use ', suffix: ' in production.' }
    const range = locateAnchor(root, anchor)
    expect(range.startContainer.parentElement.textContent).toContain('Never use')
  })

  it('still finds the quote after the text around it changed', () => {
    html('<p>Completely new intro. The default port 8080 is still used.</p>')
    const anchor = { quote: 'port 8080', prefix: 'The default ', suffix: ' is used.' }
    expect(locateAnchor(root, anchor).toString()).toBe('port 8080')
  })

  it('returns null once the quote is gone', () => {
    html('<p>The default port 8000 is used.</p>')
    expect(locateAnchor(root, { quote: 'port 8080', prefix: '', suffix: '' })).toBeNull()
  })

  it('does not match text inside code blocks', () => {
    html('<pre><code>port 8080</code></pre>')
    expect(locateAnchor(root, { quote: 'port 8080', prefix: '', suffix: '' })).toBeNull()
  })
})

describe('placeAnchors', () => {
  it('wraps each found quote and reports which were placed', () => {
    html('<p>Alpha <em>beta</em> gamma.</p><p>Delta.</p>')
    const placed = placeAnchors(root, [
      { id: 1, anchor: { quote: 'Alpha beta', prefix: '', suffix: ' gamma' } },
      { id: 2, anchor: { quote: 'missing', prefix: '', suffix: '' } },
      { id: 3, anchor: { quote: 'Delta', prefix: '', suffix: '' } },
    ])
    expect(placed).toEqual([1, 3])
    expect(marks().filter((m) => m.dataset.commentThread === '1').map((m) => m.textContent)).toEqual(['Alpha ', 'beta'])
    expect(marks().find((m) => m.dataset.commentThread === '3').textContent).toBe('Delta')
    expect(root.textContent).toBe('Alpha beta gamma.Delta.')
  })

  it('makes the first mark of a thread keyboard reachable', () => {
    html('<p>Alpha <em>beta</em></p>')
    placeAnchors(root, [{ id: 4, anchor: { quote: 'Alpha beta', prefix: '', suffix: '' } }])
    const [first, second] = marks()
    expect(first.getAttribute('tabindex')).toBe('0')
    expect(first.getAttribute('role')).toBe('button')
    expect(second.hasAttribute('tabindex')).toBe(false)
  })

  it('names the first mark as a way to open the thread', () => {
    html('<p>Alpha beta</p>')
    placeAnchors(root, [{ id: 4, anchor: { quote: 'Alpha', prefix: '', suffix: '' } }], {
      label: (anchor) => `Open comments on ${anchor.quote}`,
    })
    expect(marks()[0].getAttribute('aria-label')).toBe('Open comments on Alpha')
  })

  it('places overlapping quotes', () => {
    html('<p>one two three</p>')
    const placed = placeAnchors(root, [
      { id: 1, anchor: { quote: 'one two', prefix: '', suffix: '' } },
      { id: 2, anchor: { quote: 'two three', prefix: '', suffix: '' } },
    ])
    expect(placed).toEqual([1, 2])
    expect(root.textContent).toBe('one two three')
  })
})

describe('clearAnchors', () => {
  it('removes the marks and restores the original text nodes', () => {
    html('<p>Alpha beta gamma</p>')
    placeAnchors(root, [{ id: 1, anchor: { quote: 'beta', prefix: '', suffix: '' } }])
    clearAnchors(root)
    expect(marks()).toHaveLength(0)
    expect(root.innerHTML).toBe('<p>Alpha beta gamma</p>')
  })
})
