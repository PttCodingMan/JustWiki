"""Markdown parsing shared by the backend: the wikilink inline rule and a
plain-text flattener for places that show page content outside the viewer."""
from markdown_it import MarkdownIt
from markdown_it.rules_inline import StateInline
from mdit_py_plugins.container import container_plugin
from mdit_py_plugins.tasklists import tasklists_plugin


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
    close = src.find("]]", start + open_len)
    if close == -1:
        return False
    inside = src[start + open_len:close]
    if not inside or "\n" in inside:
        return False
    if not silent:
        slug, sep, display = inside.partition("|")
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
    for kind in ("info", "warning", "tip", "danger"):
        md.use(container_plugin, name=kind)
    md.inline.ruler.before("link", "wikilink", wikilink_rule)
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


# 清單項目（心智圖頁面整頁都是）各自是一個詞組，只用空白接起來會讀成一長串字
_LIST_ITEM_SEPARATOR = " · "


def markdown_to_plain(text: str) -> str:
    """Readable text of a page: markup removed, link and image labels kept,
    whitespace collapsed to single spaces, and consecutive list items
    separated by a middle dot."""
    out = []
    list_depth = 0
    previous_was_item = False
    for token in _parser.parse(text or ""):
        if token.type == "list_item_open":
            list_depth += 1
            continue
        if token.type == "list_item_close":
            list_depth -= 1
            continue
        if token.type == "inline":
            part = _inline_text(token)
        elif token.type in ("fence", "code_block"):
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
