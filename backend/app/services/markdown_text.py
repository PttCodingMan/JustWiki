"""Markdown parsing shared by the backend: the wikilink inline rule and a
plain-text flattener for places that show page content outside the viewer."""
import re
import unicodedata
from bisect import bisect_right
from collections.abc import Callable
from dataclasses import dataclass

from markdown_it import MarkdownIt
from markdown_it.rules_inline import StateInline
from mdit_py_plugins.container import container_plugin
from mdit_py_plugins.tasklists import tasklists_plugin

from app.services.image_layout import image_layout_rule

# A `[[...]]` body is at most this long and holds no brackets or line breaks.
# Matching it with a bounded pattern that stops at the next `[` keeps a run of
# unclosed `[[` linear; searching ahead for `]]` from every opener was
# quadratic. Mirrored in frontend/src/lib/markdown.js and wikilink.py.
MAX_WIKILINK_BODY = 1000
WIKILINK_BODY_RE = re.compile(rf"[^\[\]\n]{{1,{MAX_WIKILINK_BODY}}}\]\]")


def wikilink_rule(state: StateInline, silent: bool) -> bool:
    """Inline rule for ``[[slug]]``, ``[[slug|display]]`` and ``![[slug]]``.

    Mirrors ``wikilinkRule`` in ``frontend/src/lib/markdown.js``. Transclusion
    is not expanded here: ``![[slug]]`` becomes the same token as a link.
    """
    src, start = state.src, state.pos
    if src.startswith("![[", start):
        open_len = 3
    elif src.startswith("[[", start):
        open_len = 2
    else:
        return False
    body_start = start + open_len
    match = WIKILINK_BODY_RE.match(src, body_start)
    if match is None:
        return False
    close = match.end() - 2
    inside = src[body_start:close]
    if not silent:
        slug, sep, display = inside.partition("|")
        if sep:
            # 表格外手寫的 `[[slug\|標題]]` 也指向 slug；表格裡的 `\|` 在拆欄時就被拿掉了
            slug = slug.removesuffix("\\")
        token = state.push("wikilink", "", 0)
        token.meta = {"slug": slug.strip(), "display": (display if sep else slug).strip()}
    state.pos = close + 2
    return True


def _build_parser() -> MarkdownIt:
    md = (
        MarkdownIt("commonmark", {"html": False, "linkify": True})
        .enable(["table", "strikethrough", "linkify"])
        .use(tasklists_plugin)
    )
    for kind in ("info", "warning", "tip", "danger", "sticky"):
        md.use(container_plugin, name=kind)
    md.inline.ruler.before("link", "wikilink", wikilink_rule)
    md.core.ruler.after("text_join", "image_layout", image_layout_rule)
    return md


_parser = _build_parser()


def _inline_text(token) -> str:
    parts = []
    for child in token.children or []:
        if child.type in ("text", "code_inline"):
            parts.append(child.content)
        elif child.type == "wikilink":
            parts.append(child.meta["display"])
        elif child.type == "image":
            parts.append(child.content)
        elif child.type in ("softbreak", "hardbreak"):
            parts.append(" ")
    return "".join(parts)


def wikilink_targets(text: str) -> list[str]:
    """Slugs of every rendered ``[[slug]]`` and ``![[slug]]`` in ``text``.
    Wikilinks inside code are not links."""
    return [
        child.meta["slug"]
        for token in _parser.parse(text or "")
        if token.type == "inline"
        for child in token.children or []
        if child.type == "wikilink" and child.meta["slug"]
    ]


def on_table_row(text: str) -> Callable[[int], bool]:
    """Whether a character offset of ``text`` lies on a GFM table row, where
    ``|`` separates cells and a wikilink label has to follow ``\\|``."""
    rows = {line for token in _parser.parse(text) if token.type == "table_open" for line in range(*token.map)}
    line_starts = [0, *(m.end() for m in re.finditer("\n", text))]
    return lambda offset: bisect_right(line_starts, offset) - 1 in rows


def link_targets(text: str) -> list[str]:
    """Targets of every rendered link in ``text``: inline, reference, autolinks
    and linkified URLs. Images, wikilinks and links inside code are not links."""
    return [
        child.attrs["href"]
        for token in _parser.parse(text or "")
        if token.type == "inline"
        for child in token.children or []
        if child.type == "link_open"
    ]


# 清單項目（心智圖頁面整頁都是）各自是一個詞組，只用空白接起來會讀成一長串字
_LIST_ITEM_SEPARATOR = " · "


def markdown_to_plain(text: str, *, code: bool = True, headings: bool = True) -> str:
    """Readable text of a page: markup removed, link and image labels kept,
    whitespace collapsed to single spaces, and consecutive list items
    separated by a middle dot. ``code=False`` leaves out code blocks and
    ``headings=False`` leaves out headings."""
    out = []
    list_depth = 0
    previous_was_item = False
    in_heading = False
    for token in _parser.parse(text or ""):
        if token.type in ("heading_open", "heading_close"):
            in_heading = token.type == "heading_open"
            continue
        if in_heading and not headings:
            continue
        if token.type == "list_item_open":
            list_depth += 1
            continue
        if token.type == "list_item_close":
            list_depth -= 1
            continue
        if token.type == "inline":
            part = _inline_text(token)
        elif token.type in ("fence", "code_block"):
            if not code:
                continue
            part = token.content
        else:
            continue
        words = " ".join(part.split())
        if not words:
            continue
        is_item = list_depth > 0
        if out:
            out.append(_LIST_ITEM_SEPARATOR if previous_was_item and is_item else " ")
        out.append(words)
        previous_was_item = is_item
    return "".join(out)


_FOOTNOTE_MARK_RE = re.compile(r"\[\^[^\]\s]+\]")


def _heading_anchor(source: str) -> str:
    """Mirrors ``slugifyHeading`` in frontend/src/lib/markdown.js."""
    dashed = re.sub(r"\s+", "-", source.strip())
    kept = "".join(
        c for c in dashed if c in "-_" or unicodedata.category(c)[0] in "LN"
    )
    return re.sub(r"-+", "-", kept).strip("-").lower()


def _headings(tokens) -> list[tuple]:
    """``(heading_open token, inline token, id)`` of every heading, with the
    ids the viewer assigns (``headingIdsRule`` in frontend/src/lib/markdown.js).
    tests/fixtures/ask/heading_anchors.json holds both sides to the same ids."""
    used: set[str] = set()
    # Ids are never freed, so a base's search can go on from where it stopped;
    # starting over each time was quadratic for a page repeating one heading.
    next_suffix: dict[str, int] = {}
    out = []
    for i, token in enumerate(tokens):
        if token.type != "heading_open":
            continue
        inline = tokens[i + 1] if i + 1 < len(tokens) else None
        if inline is None or inline.type != "inline":
            continue
        base = _heading_anchor(_FOOTNOTE_MARK_RE.sub("", inline.content)) or "section"
        anchor, n = base, next_suffix.get(base, 1)
        while anchor in used:
            anchor = f"{base}-{n}"
            n += 1
        next_suffix[base] = n
        used.add(anchor)
        out.append((token, inline, anchor))
    return out


def heading_ids(text: str) -> list[str]:
    """The id the viewer gives each heading of ``text``, in order."""
    return [anchor for _, _, anchor in _headings(_parser.parse(text or ""))]


@dataclass(frozen=True)
class HeadingSection:
    # Plain text of the enclosing headings, outermost first; empty before the
    # first heading.
    headings: tuple[str, ...]
    # The viewer's id for the section's own heading; '' before the first one.
    anchor: str
    # Markdown below the heading, up to the next heading of any level.
    text: str


# markdown-it's line ends. str.splitlines() also breaks at \x0b, \x0c, \u2028
# and others, which would shift every line number after one.
_LINE_END_RE = re.compile(r"\r\n?|\n")


def _section_marks(text: str) -> list[tuple[int, int, int, str, str]]:
    """``(first line, line after it, level, plain text, id)`` of every heading
    that starts a section. Headings nested in a quote or callout do not, but
    still take their ids."""
    return [
        (token.map[0], token.map[1], int(token.tag[1]), " ".join(_inline_text(inline).split()), anchor)
        for token, inline, anchor in _headings(_parser.parse(text))
        if token.level == 0 and token.map
    ]


def heading_sections(text: str) -> list[HeadingSection]:
    """``text`` cut at its top-level headings; sections without text are
    left out. Headings nested in a quote or callout stay inside their section."""
    text = text or ""
    lines = _LINE_END_RE.split(text)
    marks = _section_marks(text)
    sections = []
    path: list[tuple[int, str]] = []
    start, anchor = 0, ""
    for begin, end, level, title, next_anchor in [*marks, (len(lines), len(lines), 0, "", "")]:
        body = "\n".join(lines[start:begin]).strip()
        if body:
            sections.append(HeadingSection(tuple(t for _, t in path), anchor, body))
        path = [(lv, t) for lv, t in path if lv < level] + [(level, title)]
        start, anchor = end, next_anchor
    return sections


@dataclass(frozen=True)
class PageSection:
    level: int
    # Plain text of the heading.
    heading: str
    # The viewer's id for the heading.
    anchor: str
    # Exact slice of the page: the heading line, its body and every deeper
    # heading below it.
    text: str


def page_sections(text: str) -> list[PageSection]:
    """Every top-level heading of ``text`` with its section, up to the next
    top-level heading of the same or a higher level. Unlike `heading_sections`,
    the text is left as stored, so it can be found in the page again. Headings
    nested in a quote or callout stay inside their section."""
    text = text or ""
    line_starts = [0, *(m.end() for m in _LINE_END_RE.finditer(text))]
    marks = [
        (line_starts[line], level, heading, anchor)
        for line, _, level, heading, anchor in _section_marks(text)
    ]
    sections = []
    for i, (start, level, heading, anchor) in enumerate(marks):
        end = next((marks[j][0] for j in range(i + 1, len(marks)) if marks[j][1] <= level), len(text))
        sections.append(PageSection(level, heading, anchor, text[start:end]))
    return sections
