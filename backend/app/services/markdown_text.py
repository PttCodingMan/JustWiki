"""Markdown parsing shared by the backend: the wikilink inline rule and a
plain-text flattener for places that show page content outside the viewer."""
import re
from bisect import bisect_right
from collections.abc import Callable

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
