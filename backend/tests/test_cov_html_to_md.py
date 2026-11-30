"""Coverage for the stdlib HTML → Markdown converter used by imports."""
import pytest

from app.services.html_to_md import html_to_markdown as h


@pytest.mark.parametrize(
    "html, expected",
    [
        # Hard breaks survive whitespace collapsing as "two spaces + newline".
        ("<p>a<br/>b</p>", "a  \nb\n"),
        # Skipped elements contribute nothing, inline or inside code.
        ("<p>x<script>alert(1)</script>y</p>", "xy\n"),
        ("<p><code><script>no</script>z</code></p>", "`z`\n"),
        # <br> inside code becomes whitespace (collapsed by the inline pass).
        ("<p><code>x<br>y</code></p>", "`x y`\n"),
        # Images: brackets stripped from alt, URLs with spaces wrapped in <>,
        # images without src dropped.
        ('<p><img alt="a[b]" src="/m/x y.png"> <img alt="no"></p>', "![ab](</m/x y.png>)\n"),
        # Links: parens force <> wrapping; missing href / empty label → text.
        (
            '<p><a href="http://x/(1)">link</a> <a href="">nohref</a> <a href="/z"> </a></p>',
            "[link](<http://x/(1)>) nohref\n",
        ),
        # Emphasis family; whitespace-only content is not wrapped.
        (
            "<p><b>bold</b> <i> it </i> <del>gone</del> <strong> </strong></p>",
            "**bold** *it* ~~gone~~\n",
        ),
        # Code spans pick a fence longer than any backtick run and pad when
        # the content starts/ends with a backtick; blank code is dropped.
        (
            "<p><code>`tick`</code> <kbd>  </kbd> <code>a``b</code></p>",
            "`` `tick` `` ```a``b```\n",
        ),
        # A block nested in a non-block inline element keeps its text.
        ("<span>x<p>blk</p></span>", "x blk\n"),
        # A block inside a <p> splits the paragraph.
        ("<p>pre<div>inner</div>post</p>", "pre\n\ninner\n\npost\n"),
        # Empty headings vanish; inline formatting inside headings is kept.
        ("<h2></h2><h3>Title <em>x</em></h3>", "### Title *x*\n"),
        ("<hr>", "---\n"),
        # Fenced code: language from class, fence longer than inner ``` run.
        (
            '<pre><code class="language-python">print(1)\n```inner```\n</code></pre>',
            "````python\nprint(1)\n```inner```\n````\n",
        ),
        # language-text / plaintext → no language; class read from <pre>.
        ('<pre class="language-text">plain</pre>', "```\nplain\n```\n"),
        ('<pre><code class="language-plaintext">p</code></pre>', "```\np\n```\n"),
        # Wiki.js callouts map to ::: blocks.
        ('<blockquote class="is-warning"><p>careful</p></blockquote>', ":::warning\n\ncareful\n\n:::\n"),
        ('<blockquote class="is-success"><p>yay</p></blockquote>', ":::tip\n\nyay\n\n:::\n"),
        # Plain blockquote: blank lines between paragraphs become ">".
        ("<blockquote><p>one</p><p>two</p></blockquote>", "> one\n>\n> two\n"),
        # figcaption → italic; empty figcaption dropped.
        (
            '<figure><img src="a.png"><figcaption>cap</figcaption></figure><figcaption></figcaption>',
            "![](a.png)\n\n*cap*\n",
        ),
        # summary / dt → bold; empty summary dropped.
        (
            "<details><summary>Sum</summary><p>body</p></details>"
            "<dl><dt>T</dt><dd>D</dd></dl><summary></summary>",
            "**Sum**\n\nbody\n\n**T**\n\nD\n",
        ),
        # A stray <li> outside any list still renders as a bullet.
        ("<li>stray</li>", "- stray\n"),
        # Ordered lists honour start=, fall back to 1 on garbage, and indent
        # continuation lines under the marker; empty items keep the marker.
        (
            '<ol start="3"><li>a</li><li><p>b</p><p>c</p></li></ol>'
            '<ol start="x"><li>q</li></ol><ul><li></li></ul>',
            "3. a\n4. b\n   c\n\n1. q\n\n-\n",
        ),
        # Tables: header row + separator, short rows padded, pipes escaped,
        # multi-block cells and <br> joined with <br>, stray text ignored.
        (
            "<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>"
            "<tr><td>1|2</td></tr><tr><td><p>x</p><p>y</p></td><td>a<br>b</td></tr>"
            "</tbody>text</table>",
            "| A | B |\n|---|---|\n| 1\\|2 |  |\n| x<br>y | a<br>b |\n",
        ),
        ("<table><tr><td>only</td></tr></table>", "| only |\n|---|\n"),
        # A table with only empty rows yields nothing.
        ("<table><tr></tr></table>", "\n"),
        # Stray end tags are ignored.
        ("<div>a</b>b</div>", "ab\n"),
        # Markdown-significant characters in text are escaped.
        ("<p>*star* _u_ [br] \\ `t`</p>", "\\*star\\* \\_u\\_ \\[br\\] \\\\ \\`t\\`\n"),
    ],
)
def test_html_to_markdown(html, expected):
    assert h(html) == expected


def test_skip_elements_are_dropped_at_block_level():
    md = h("<head><title>T</title></head><body><p>kept</p><style>p{}</style></body>")
    assert md == "kept\n"


def test_excess_blank_lines_are_collapsed():
    md = h("<p>a</p><div></div><div></div><p>b</p>")
    assert md == "a\n\nb\n"
