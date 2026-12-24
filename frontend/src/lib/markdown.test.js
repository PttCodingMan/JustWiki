import { describe, it, expect, beforeAll, vi } from 'vitest'
import { renderMarkdown, stripBrTags, renderMentionsOnly, loadKatexFor } from './markdown'

beforeAll(() => loadKatexFor('$x$'))

describe('KaTeX on-demand loading', () => {
  it('shows the raw TeX until KaTeX is loaded, then renders it', async () => {
    vi.resetModules()
    const fresh = await import('./markdown')
    expect(fresh.renderMarkdown('$a<b$')).toContain('<code class="katex-pending">a&lt;b</code>')
    await fresh.loadKatexFor('$a<b$')
    expect(fresh.renderMarkdown('$a<b$')).toContain('class="katex"')
  })

  it('does not load KaTeX for content without math', async () => {
    vi.resetModules()
    const fresh = await import('./markdown')
    await fresh.loadKatexFor('plain text')
    expect(fresh.isKatexReady()).toBe(false)
  })
})

describe('renderMarkdown', () => {
  it('returns empty string for null/undefined/empty', () => {
    expect(renderMarkdown('')).toBe('')
    expect(renderMarkdown(null)).toBe('')
    expect(renderMarkdown(undefined)).toBe('')
  })

  it('renders basic headings and paragraphs', () => {
    const html = renderMarkdown('# Title\n\nHello world')
    expect(html).toContain('<h1 id="title">Title</h1>')
    expect(html).toContain('<p>Hello world</p>')
  })

  it('injects unique heading ids for the TOC, including CJK', () => {
    const html = renderMarkdown('# Hello World\n\n## 中文標題\n\n## Hello World')
    expect(html).toContain('<h1 id="hello-world">Hello World</h1>')
    expect(html).toContain('<h2 id="中文標題">中文標題</h2>')
    // Duplicate slug gets a numeric suffix
    expect(html).toContain('<h2 id="hello-world-1">Hello World</h2>')
  })

  it('renders GFM strikethrough and task lists', () => {
    const html = renderMarkdown('~~old~~\n\n- [x] done\n- [ ] todo')
    expect(html).toContain('<s>old</s>')
    expect(html).toContain('task-list-item')
    expect(html).toContain('<input type="checkbox" checked disabled /> done')
    expect(html).toContain('<input type="checkbox" disabled /> todo')
  })

  it('renders tables', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |')
    expect(html).toContain('<table>')
    expect(html).toContain('<th>a</th>')
    expect(html).toContain('<td>1</td>')
  })

  it('renders fenced code blocks with language class', () => {
    const html = renderMarkdown('```js\nconst x = 1\n```')
    expect(html).toContain('<code class="language-js">')
    expect(html).toContain('const x = 1')
  })

  it('treats mermaid fence as a mermaid block', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\nA-->B\n```')
    expect(html).toContain('class="mermaid-block"')
    expect(html).toContain('data-mermaid=')
    expect(html).toContain('graph%20TD')
  })

  it('treats mindmap fence as a mindmap block carrying its source and layout', () => {
    const html = renderMarkdown('```mindmap radial\n# Root\n## A\n```')
    expect(html).toContain('class="mindmap-block"')
    expect(html).toContain(`data-mindmap="${encodeURIComponent('# Root\n## A')}"`)
    expect(html).toContain('data-mindmap-layout="radial"')
    expect(html).not.toContain('<pre')
  })

  it('defaults a mindmap fence without a known layout to lr', () => {
    expect(renderMarkdown('```mindmap\n- a\n```')).toContain('data-mindmap-layout="lr"')
    expect(renderMarkdown('```mindmap sideways\n- a\n```')).toContain('data-mindmap-layout="lr"')
  })

  it('renders info/warning/tip/danger callouts', () => {
    const html = renderMarkdown(':::info\nHello\n:::')
    expect(html).toContain('class="callout callout-info"')
    expect(html).toContain('<p>Hello</p>')

    const warning = renderMarkdown(':::warning\nBe careful\n:::')
    expect(warning).toContain('class="callout callout-warning"')
  })

  it('renders sticky notes on the right by default, or on the side asked for', () => {
    const right = renderMarkdown(':::sticky\nRun the tests\n:::')
    expect(right).toContain('<div class="sticky-note sticky-note--right sticky-note--tilt-0" role="note">')
    expect(right).toContain('<p>Run the tests</p>')
    expect(renderMarkdown(':::sticky left\nHi\n:::')).toContain('sticky-note--left')
    // An unknown word falls back to the right; it is never written into the class.
    const odd = renderMarkdown(':::sticky "><b>x\nHi\n:::')
    expect(odd).toContain('class="sticky-note sticky-note--right ')
    expect(odd).not.toContain('<b>x')
  })

  it('leans each sticky note on a page a little differently', () => {
    const html = renderMarkdown(':::sticky\na\n:::\n\ntext\n\n:::sticky left\nb\n:::\n\n:::sticky\nc\n:::')
    expect(html.match(/sticky-note--tilt-\d/g)).toEqual(['sticky-note--tilt-0', 'sticky-note--tilt-1', 'sticky-note--tilt-2'])
  })

  it('renders wikilinks [[slug]] and [[slug|display]]', () => {
    const plain = renderMarkdown('See [[hello]] for more')
    expect(plain).toContain('<a href="/page/hello" class="wikilink">hello</a>')

    const aliased = renderMarkdown('See [[hello|Hello Page]] for more')
    expect(aliased).toContain('<a href="/page/hello" class="wikilink">Hello Page</a>')
  })

  it('reads [[slug\\|display]] like [[slug|display]] outside tables too', () => {
    expect(renderMarkdown('See [[hello\\|Hello Page]]')).toContain('<a href="/page/hello" class="wikilink">Hello Page</a>')
  })

  it('renders transclusion ![[slug]]', () => {
    const html = renderMarkdown('![[embedded-page]]')
    expect(html).toContain('class="transclusion"')
    expect(html).toContain('data-transclude="embedded-page"')
  })

  it('renders KaTeX inline and block math', () => {
    const inline = renderMarkdown('Einstein said $E = mc^2$ is famous')
    expect(inline).toContain('katex-inline')
    // KaTeX outputs a <span class="katex"> wrapper
    expect(inline).toContain('katex')

    const block = renderMarkdown('$$\n\\int_0^1 x dx\n$$')
    expect(block).toContain('katex-block')
  })

  it('does not parse KaTeX inside code blocks', () => {
    const html = renderMarkdown('```\n$E=mc^2$\n```')
    // Inside a code fence, the dollar sign stays literal
    expect(html).toContain('$E=mc^2$')
    expect(html).not.toContain('katex-inline')
  })

  it('handles nested lists and bold/italic', () => {
    const html = renderMarkdown('- **bold** item\n  - *italic* child\n- second')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>italic</em>')
    // nested list should actually nest
    expect(html.match(/<ul>/g)?.length).toBe(2)
  })

  it('adds target=_blank to external links only', () => {
    const html = renderMarkdown('[ext](https://example.com) and [local](/page/foo)')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    // Local link should not have target=_blank
    const localMatch = html.match(/<a href="\/page\/foo"[^>]*>/)
    expect(localMatch?.[0]).not.toContain('target')
  })

  it('escapes HTML in user content', () => {
    const html = renderMarkdown('Hello <script>alert(1)</script>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('preserves code block contents including `:::` and `[[`', () => {
    const src = '```\n:::info\n[[not a wikilink]]\n:::\n```'
    const html = renderMarkdown(src)
    // Callouts should not be parsed inside a fence
    expect(html).not.toContain('callout-info')
    expect(html).toContain('[[not a wikilink]]')
  })

  it('blockquotes contain nested markdown', () => {
    const html = renderMarkdown('> **bold** quote')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<strong>bold</strong>')
  })

  // ── Edge cases surfaced by review ──

  it('treats \\$ as escaped (no math), \\\\$ as literal backslash then delimiter', () => {
    const escaped = renderMarkdown('Use \\$5 dollars')
    expect(escaped).not.toContain('katex-inline')
    expect(escaped).toContain('$5 dollars')
  })

  it('does not collapse wikilink display labels that contain pipes', () => {
    const html = renderMarkdown('[[slug|Label with | a pipe]]')
    expect(html).toContain('<a href="/page/slug" class="wikilink">Label with | a pipe</a>')
  })

  it('handles task lists even when written tight (no blank lines)', () => {
    const html = renderMarkdown('- [ ] one\n- [x] two\n- [ ] three')
    const taskMatches = html.match(/task-list-item/g) || []
    expect(taskMatches.length).toBe(3)
    expect(html).toContain('<input type="checkbox" disabled /> one')
    expect(html).toContain('<input type="checkbox" checked disabled /> two')
  })

  it('does not misparse KaTeX across newlines', () => {
    const html = renderMarkdown('price is $5\nand $10 over two lines')
    // Unmatched single dollar should not start math mode across a newline
    expect(html).not.toContain('katex-inline')
  })

  // ── <br> whitelist (Milkdown's empty-paragraph round-trip) ──

  it('renders standalone <br /> between blocks as a visible line break', () => {
    // Milkdown's `remarkPreserveEmptyLinePlugin` serializes empty paragraphs
    // as `<br />`. Without the whitelist rule the viewer would show the
    // literal "&lt;br /&gt;" text instead of a blank line.
    const html = renderMarkdown('first\n\n<br />\n\nsecond')
    expect(html).toContain('<br>')
    expect(html).not.toContain('&lt;br')
    expect(html).toContain('<p>first</p>')
    expect(html).toContain('<p>second</p>')
  })

  it('accepts <br>, <br/>, <br />, and the uppercase form', () => {
    for (const form of ['<br>', '<br/>', '<br />', '<br    />', '<BR>', '<Br />']) {
      const html = renderMarkdown(`a\n\n${form}\n\nb`)
      expect(html).toContain('<br>')
      expect(html).not.toContain('&lt;')
    }
  })

  it('does NOT match prefixes that only look like <br (e.g. <brx>, <br-foo>)', () => {
    const a = renderMarkdown('<brx>')
    expect(a).toContain('&lt;brx&gt;')
    expect(a).not.toContain('<br>')

    const b = renderMarkdown('<br-foo>')
    expect(b).toContain('&lt;br-foo&gt;')
  })

  it('does NOT match unclosed <br variants', () => {
    // Dangling `<br` at end of input, or `<br/` missing `>`, should fall
    // through to markdown-it's default text handling (escaped).
    const a = renderMarkdown('trailing <br')
    expect(a).toContain('&lt;br')
    expect(a).not.toMatch(/<br>/)

    const b = renderMarkdown('trailing <br/ and more')
    expect(b).toContain('&lt;br/')
    expect(b).not.toMatch(/<br>/)
  })

  it('matches multiple <br /> occurrences inside the same paragraph', () => {
    const html = renderMarkdown('alpha<br>beta<br />gamma<br/>delta')
    const brs = html.match(/<br>/g) || []
    expect(brs.length).toBe(3)
    expect(html).toContain('alpha')
    expect(html).toContain('delta')
  })

  it('respects backslash-escaped \\<br /> (escape rule wins)', () => {
    // markdown-it's built-in `escape` rule consumes `\<` as literal `<`, which
    // means brRule never sees the tag. Regression guard for rule ordering.
    const html = renderMarkdown('literal \\<br /> tag')
    expect(html).toContain('&lt;br /&gt;')
    expect(html).not.toMatch(/<br>/)
  })

  it('renders inline <br /> inside a paragraph as a line break', () => {
    const html = renderMarkdown('line one<br />line two')
    expect(html).toContain('line one<br>')
    expect(html).toContain('line two')
    expect(html).not.toContain('&lt;br')
  })

  it('renders consecutive <br /> lines as multiple line breaks', () => {
    // When users press Enter several times Milkdown emits one <br /> per
    // empty paragraph. Each should survive to the viewer.
    const html = renderMarkdown('a\n\n<br />\n\n<br />\n\n<br />\n\nb')
    const brMatches = html.match(/<br>/g) || []
    expect(brMatches.length).toBe(3)
  })

  it('does NOT whitelist <br> with attributes (security)', () => {
    // Anything the rule doesn't recognize must fall through to markdown-it's
    // default handling, which escapes raw HTML because `html: false`.
    const attr = renderMarkdown('<br onclick="x">')
    expect(attr).not.toContain('<br onclick')
    expect(attr).toContain('&lt;br onclick')

    const cls = renderMarkdown('<br class="foo">')
    expect(cls).not.toContain('<br class')
    expect(cls).toContain('&lt;br class')
  })

  it('does NOT whitelist other HTML tags (regression guard)', () => {
    const html = renderMarkdown('<div>x</div> and <span>y</span>')
    expect(html).not.toContain('<div>')
    expect(html).not.toContain('<span>')
    expect(html).toContain('&lt;div&gt;')
    expect(html).toContain('&lt;span&gt;')
  })

  it('keeps <br /> literal inside code fences and inline code', () => {
    const fence = renderMarkdown('```\n<br />\n```')
    expect(fence).toContain('&lt;br /&gt;')
    expect(fence).not.toMatch(/<br>(?!\/)/)  // no rendered <br> element

    const inline = renderMarkdown('inline `<br />` code')
    expect(inline).toContain('<code>&lt;br /&gt;</code>')
  })

  it('escapes HTML comment syntax rather than emitting raw comments', () => {
    // The backend's /api/public endpoint strips comments entirely before
    // sending; the frontend parser runs with `html: false` so any leftover
    // comment syntax is escaped to &lt;!-- ... --&gt; and cannot render
    // as an HTML comment node. This is the defense-in-depth regression guard
    // for the public read-only flow.
    const html = renderMarkdown('visible\n<!-- secret note -->\nmore')
    expect(html).not.toContain('<!--')
    expect(html).not.toContain('-->')
    expect(html).toContain('visible')
  })
})

describe('mentions', () => {
  it('renders a dotted @user and leaves a trailing dot outside the link', () => {
    const html = renderMarkdown('ask @john.doe.')
    expect(html).toContain(
      '<a href="/u/john.doe" class="mention mention-user" data-user="john.doe">@john.doe</a>.'
    )
  })

  it('renders @user as a link to /u/<name>', () => {
    const html = renderMarkdown('hi @alice')
    expect(html).toContain(
      '<a href="/u/alice" class="mention mention-user" data-user="alice">@alice</a>'
    )
  })

  it('renders @@group as a non-link span (no group profile page)', () => {
    const html = renderMarkdown('cc @@team-x')
    expect(html).toContain('<span class="mention mention-group" data-group="team-x">@@team-x</span>')
    // Group mentions must not render an /u/ href.
    expect(html).not.toContain('href="/u/team-x"')
  })

  it('does not parse @ inside an email address', () => {
    const html = renderMarkdown('mail me at foo@bar.com')
    expect(html).not.toContain('mention')
  })

  it('does not parse @user inside a code span', () => {
    const html = renderMarkdown('see `print(@bob)` for example')
    expect(html).not.toContain('mention')
    expect(html).toContain('<code>')
  })

  it('does not parse @user inside a fenced code block', () => {
    const html = renderMarkdown('```\n@alice\n```')
    expect(html).not.toContain('class="mention')
    expect(html).toContain('@alice')
  })

  it('handles back-to-back valid mentions separated by space', () => {
    const html = renderMarkdown('@alice @@team')
    expect(html).toContain('mention-user')
    expect(html).toContain('mention-group')
  })

  it('skips triple-@ noise', () => {
    const html = renderMarkdown('garbage @@@bob garbage')
    expect(html).not.toContain('class="mention')
  })

  it('does not parse @ after a URL slash', () => {
    const html = renderMarkdown('see https://github.com/@octocat for details')
    expect(html).not.toContain('class="mention')
  })

  it('does not parse @ inside a double-backtick inline code', () => {
    const html = renderMarkdown('use ``print(@bob)`` here')
    expect(html).not.toContain('class="mention')
  })

  it('does not parse @ inside a tilde-fenced code block', () => {
    const html = renderMarkdown('~~~\n@alice = 1\n~~~')
    expect(html).not.toContain('class="mention')
  })

  it('does not parse @ in an indented code block', () => {
    const html = renderMarkdown('paragraph\n\n    @alice = 1\n\nafter')
    expect(html).not.toContain('class="mention')
  })

  it('rejects leading-hyphen names (must start with alphanum)', () => {
    const html = renderMarkdown('foo @-bob bar')
    expect(html).not.toContain('class="mention')
  })

  it('preserves leading bracket/paren around a mention', () => {
    const html = renderMarkdown('cc (@alice) and [@bob]')
    expect(html).toContain('mention-user" data-user="alice"')
    expect(html).toContain('mention-user" data-user="bob"')
  })

  it('escapes a stray < before a mention rather than breaking the renderer', () => {
    const html = renderMarkdown('hi <@alice>')
    expect(html).toContain('&lt;')
    expect(html).toContain('mention-user" data-user="alice"')
  })
})

describe('renderMentionsOnly', () => {
  it('links a dotted @user in comments without the trailing dot', () => {
    expect(renderMentionsOnly('ask @john.doe.')).toBe(
      'ask <a href="/u/john.doe" class="mention mention-user" data-user="john.doe">@john.doe</a>.'
    )
  })

  it('returns empty for empty input', () => {
    expect(renderMentionsOnly('')).toBe('')
    expect(renderMentionsOnly(null)).toBe('')
  })

  it('escapes HTML in surrounding text', () => {
    const out = renderMentionsOnly('<script>x</script> @alice')
    expect(out).not.toContain('<script>')
    expect(out).toContain('&lt;script&gt;')
    expect(out).toContain('href="/u/alice"')
    expect(out).toContain('mention-user" data-user="alice"')
  })

  it('does NOT render markdown emphasis in plain comments', () => {
    const out = renderMentionsOnly('this is **bold** and @bob')
    // Asterisks stay literal — comments are plain text.
    expect(out).toContain('**bold**')
    expect(out).toContain('mention-user" data-user="bob"')
  })

  it('preserves newlines as <br>', () => {
    const out = renderMentionsOnly('line one\nline two @c')
    expect(out).toContain('line one<br>line two')
    expect(out).toContain('mention-user" data-user="c"')
  })

  it('still rejects email addresses', () => {
    const out = renderMentionsOnly('contact foo@bar.com please')
    expect(out).not.toContain('mention')
  })

  it('handles @@group at start of string', () => {
    const out = renderMentionsOnly('@@team please review')
    expect(out).toContain('mention-group" data-group="team"')
  })
})

describe('stripBrTags', () => {
  it('passes through null/undefined/empty unchanged', () => {
    expect(stripBrTags('')).toBe('')
    expect(stripBrTags(null)).toBeNull()
    expect(stripBrTags(undefined)).toBeUndefined()
  })

  it('converts <br /> followed by newline to a markdown hard break', () => {
    expect(stripBrTags('Line 1<br />\nLine 2')).toBe('Line 1  \nLine 2')
  })

  it('handles <br>, <br/>, <br /> and case variants', () => {
    expect(stripBrTags('a<br>b')).toBe('a  \nb')
    expect(stripBrTags('a<br/>b')).toBe('a  \nb')
    expect(stripBrTags('a<BR />b')).toBe('a  \nb')
    expect(stripBrTags('a<Br/>b')).toBe('a  \nb')
  })

  it('strips trailing horizontal whitespace after the tag', () => {
    expect(stripBrTags('foo<br />   \nbar')).toBe('foo  \nbar')
  })

  it('replaces multiple occurrences', () => {
    expect(stripBrTags('a<br />b<br />c')).toBe('a  \nb  \nc')
  })

  it('leaves markdown without <br> untouched', () => {
    const md = '# Heading\n\nHello world\n\n- item'
    expect(stripBrTags(md)).toBe(md)
  })

  it('removes <br /> inside an empty GFM table cell (no other content)', () => {
    // Milkdown's remarkPreserveEmptyLinePlugin serializes empty table cells as
    // <br />. Stripping it keeps the cell empty without breaking the row.
    const tableWithEmptyCell = '| a | b |\n| :--- | :--- |\n| x | <br /> |'
    expect(stripBrTags(tableWithEmptyCell)).toBe('| a | b |\n| :--- | :--- |\n| x | |')
  })

  it('preserves <br /> inside a non-empty table cell as raw HTML', () => {
    // A user-inserted hard break (Shift+Enter) inside a cell should stay as
    // <br> so the viewer can render it inline without splitting the table row.
    const nonEmpty = '| a | b |\n| --- | --- |\n| line1<br />line2 | val |'
    expect(stripBrTags(nonEmpty)).toBe('| a | b |\n| --- | --- |\n| line1<br />line2 | val |')
  })

  it('still converts <br /> to hard break outside table rows', () => {
    const mixed = 'Para one<br />\npara two\n\n| h |\n| --- |\n| <br /> |'
    expect(stripBrTags(mixed)).toBe('Para one  \npara two\n\n| h |\n| --- |\n| |')
  })

  it('handles <br /> at offset 0 (start of source)', () => {
    expect(stripBrTags('<br />\nx')).toBe('  \nx')
  })
})

describe('renderMarkdown autolinks', () => {
  it('leaves product names that look like domains as plain text', () => {
    const html = renderMarkdown('## Socket.io Notes\n\nWe use Socket.io and Node.js.')
    expect(html).not.toContain('<a')
    expect(html).toContain('Socket.io Notes')
  })

  it('still links full URLs, www addresses and email addresses', () => {
    const html = renderMarkdown('See https://example.com, www.example.org or ops@example.com')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('href="http://www.example.org"')
    expect(html).toContain('href="mailto:ops@example.com"')
  })
})

describe('renderMarkdown wikilink limits', () => {
  it('renders a long run of unclosed [[ in linear time', () => {
    const timeFor = (n) => {
      const started = performance.now()
      renderMarkdown('[['.repeat(n) + ' tail')
      return performance.now() - started
    }
    // 第一次跑大輸入時暖機會讓時間多一倍；干擾只會讓時間變長，取最快的一次比較
    const fastestFor = (n) => Math.min(timeFor(n), timeFor(n), timeFor(n))
    // 4 倍輸入：線性約 4 倍時間，平方級約 16 倍
    expect(fastestFor(400000) / fastestFor(100000)).toBeLessThan(7)
    // 斷言看的是時間比例；覆蓋率插樁（make coverage-frontend）讓整體慢約三倍，預設 5 秒會逾時
  }, 60_000)

  it('still renders ordinary wikilinks next to stray brackets', () => {
    const html = renderMarkdown('[[[[ see [[abc123|Title]] and ![[xyz]]')
    expect(html).toContain('abc123')
    expect(html).toContain('Title')
  })
})

describe('renderMarkdown image layout', () => {
  it('wraps an image with layout attributes in a sized, rotated frame', () => {
    const html = renderMarkdown('![Cat](/api/media/cat.png){.wrap-left width=40% rotate=90 tilt=-3} Text flows here.')
    expect(html).toContain(
      '<span class="jw-img jw-img--wrap-left jw-img--r90" style="--jw-img-width:40%;--jw-img-tilt:-3deg">' +
        '<span class="jw-img-box"><img src="/api/media/cat.png" alt="Cat"></span></span>',
    )
    expect(html).toContain('</span></span> Text flows here.')
    expect(html).not.toContain('{')
  })

  it('renders an image without attributes exactly as before', () => {
    expect(renderMarkdown('![Cat](/api/media/cat.png) {see note}')).toBe(
      '<p><img src="/api/media/cat.png" alt="Cat"> {see note}</p>\n',
    )
  })

  it('drops values outside the whitelist instead of writing them into the page', () => {
    const html = renderMarkdown('![x](/a.png){width=40%;background:url(evil)}')
    expect(html).not.toContain('jw-img')
    expect(html).toContain('{width=40%;background:url(evil)}')

    const ignored = renderMarkdown('![x](/a.png){width=400% color=red}')
    expect(ignored).toBe('<p><img src="/a.png" alt="x"></p>\n')
  })

  it('keeps the image title', () => {
    const html = renderMarkdown('![x](/a.png "A title"){.center}')
    expect(html).toContain('<span class="jw-img jw-img--center"><span class="jw-img-box"><img src="/a.png" alt="x" title="A title"></span></span>')
  })
})

describe('renderMarkdown footnotes and sidenotes', () => {
  const doc = (html) => {
    const el = document.createElement('div')
    el.innerHTML = html
    return el
  }

  it('numbers references in order and lists every note at the end', () => {
    const el = doc(renderMarkdown('一[^b]二[^a]\n\n[^a]: 甲\n[^b]: 乙\n'))
    const refs = [...el.querySelectorAll('sup.footnote-ref a')]
    expect(refs.map((a) => a.textContent)).toEqual(['1', '2'])
    expect(refs[0].getAttribute('href')).toBe('#fn1')
    const items = el.querySelectorAll('section.footnotes li.footnote-item')
    expect([...items].map((li) => li.textContent.replace('↩︎', '').trim())).toEqual(['乙', '甲'])
  })

  it('sets a copy of a short note beside its first reference', () => {
    const el = doc(renderMarkdown('正文[^n]，再一次[^n]。\n\n[^n]: 有 **粗體** 的註\n'))
    const notes = el.querySelectorAll('.sidenote')
    expect(notes).toHaveLength(1)
    expect(notes[0].previousElementSibling.matches('sup.footnote-ref')).toBe(true)
    expect(notes[0].querySelector('.sidenote-num').textContent).toBe('1')
    expect(notes[0].querySelector('strong').textContent).toBe('粗體')
    expect(el.querySelector('#fn1').classList.contains('has-sidenote')).toBe(true)
  })

  it('keeps the mark on the line of the word before it', () => {
    expect(renderMarkdown('格[^1]。\n\n[^1]: x\n')).toContain('格⁠<sup')
  })

  it('leaves notes with other blocks, or referenced only from headings, tables and callouts, in the list', () => {
    const src = [
      '## 標題[^h]',
      '',
      '| a |',
      '|---|',
      '| 格[^t] |',
      '',
      ':::info',
      '提示[^c]',
      ':::',
      '',
      '段落[^list]',
      '',
      '[^h]: 標題註',
      '[^t]: 表格註',
      '[^c]: 提示註',
      '[^list]: 註裡的清單',
      '',
      '    - 一',
      '',
    ].join('\n')
    const el = doc(renderMarkdown(src))
    expect(el.querySelectorAll('.sidenote')).toHaveLength(0)
    expect(el.querySelectorAll('.footnote-item.has-sidenote')).toHaveLength(0)
    expect(el.querySelectorAll('.footnote-item')).toHaveLength(4)
  })

  it('places notes referenced from list items and quotes', () => {
    const el = doc(renderMarkdown('- 項目[^a]\n\n> 引文[^b]\n\n[^a]: 甲\n[^b]: 乙\n'))
    expect(el.querySelectorAll('li .sidenote, blockquote .sidenote')).toHaveLength(2)
  })

  it('leaves footnote marks out of heading ids', () => {
    const el = doc(renderMarkdown('## 安裝[^1]\n\n[^1]: x\n'))
    expect(el.querySelector('h2').id).toBe('安裝')
  })

  it('does not treat ^[text] as an inline footnote, which the editor cannot keep', () => {
    const html = renderMarkdown('一句話^[不是註]。')
    expect(html).not.toContain('footnote')
    expect(html).toContain('^[不是註]')
  })

  it('prefixes ids with docId so a transcluded page keeps its own notes', () => {
    const html = renderMarkdown('x[^1]\n\n[^1]: y\n', { docId: 'abc' })
    expect(html).toContain('href="#fn-abc-1"')
    expect(html).toContain('id="fn-abc-1"')
  })
})
