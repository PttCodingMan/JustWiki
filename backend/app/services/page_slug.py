import re
import secrets
import string
from urllib.parse import unquote

from app.services.markdown_text import on_table_row

PAGE_SLUG_LENGTH = 8
PAGE_SLUG_ALPHABET = string.ascii_letters + string.digits

_WIKILINK_TARGET_RE = re.compile(r"(!?\[\[)([^\]|]+?)((?:\\?\|[^\]]+)?\]\])")
_PAGE_URL_TARGET_RE = re.compile(r"(/(?:public/)?page/)([^\s/?#)\]\"'<>]+)")


def new_page_slug() -> str:
    return "".join(secrets.choice(PAGE_SLUG_ALPHABET) for _ in range(PAGE_SLUG_LENGTH))


def rewrite_page_slugs(content_md: str, slug_map: dict[str, str]) -> str:
    in_table = on_table_row(content_md)

    def replace_wikilink(m: re.Match) -> str:
        old_slug = m.group(2).strip()
        new_slug = slug_map.get(old_slug)
        if not new_slug:
            return m.group(0)
        if m.group(3) != "]]":
            return f"{m.group(1)}{new_slug}{m.group(3)}"
        separator = "\\|" if in_table(m.start()) else "|"
        return f"{m.group(1)}{new_slug}{separator}{old_slug}]]"

    def replace_page_url(m: re.Match) -> str:
        new_slug = slug_map.get(unquote(m.group(2)))
        return f"{m.group(1)}{new_slug}" if new_slug else m.group(0)

    content_md = _WIKILINK_TARGET_RE.sub(replace_wikilink, content_md)
    return _PAGE_URL_TARGET_RE.sub(replace_page_url, content_md)
