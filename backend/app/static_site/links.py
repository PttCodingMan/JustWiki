"""連到沒有輸出的頁面的連結改成一般文字：靜態網站上沒有那一頁，留著連結只會 404。"""
import re
from collections.abc import Callable, Iterable
from urllib.parse import unquote

from app.services.markdown_text import MAX_WIKILINK_BODY

_WIKILINK_RE = re.compile(
    rf"(!?)\[\[([^\[\]|\n]{{1,{MAX_WIKILINK_BODY}}}?)(\\?\|([^\[\]\n]{{0,{MAX_WIKILINK_BODY}}}))?\]\]"
)
# 只處理站內相對路徑：指向原本 wiki 網址的絕對連結會開到那個 wiki，不會 404
_PAGE_LINK_RE = re.compile(
    r"(?<!!)\[([^\[\]\n]*)\]\(\s*<?/page/([^/?#)\s>]+)[^)\s>]*>?(?:\s+(?:\"[^\"\n]*\"|'[^'\n]*'))?\s*\)"
)
_FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[`~]*[ \t]*$|\Z)", re.S | re.M)
_INLINE_CODE_RE = re.compile(r"(`+)(?!`).*?(?<!`)\1(?!`)", re.S)


def _outside_code(text: str, rewrite: Callable[[str], str]) -> str:
    """Apply `rewrite` to the parts of `text` that are not fenced or inline code."""
    out, pos = [], 0
    for code in (*_FENCE_RE.finditer(text), None):
        end = code.start() if code else len(text)
        prose, last = text[pos:end], 0
        for span in _INLINE_CODE_RE.finditer(prose):
            out.append(rewrite(prose[last:span.start()]))
            out.append(span.group(0))
            last = span.end()
        out.append(rewrite(prose[last:]))
        if code:
            out.append(code.group(0))
            pos = code.end()
    return "".join(out)


def unlink_missing_pages(content_md: str, kept: Iterable[str]) -> str:
    kept = set(kept)

    def wikilink(m: re.Match) -> str:
        slug = m.group(2).strip()
        if slug in kept:
            return m.group(0)
        if m.group(1):
            return ""
        return (m.group(4) if m.group(3) else slug).strip()

    def page_link(m: re.Match) -> str:
        return m.group(0) if unquote(m.group(2)) in kept else m.group(1)

    def rewrite(prose: str) -> str:
        return _PAGE_LINK_RE.sub(page_link, _WIKILINK_RE.sub(wikilink, prose))

    return _outside_code(content_md, rewrite)
