import re
from urllib.parse import unquote

from app.config import settings
from app.services.markdown_text import MAX_WIKILINK_BODY, link_targets

# Same body rule as the renderer (markdown_text.WIKILINK_BODY_RE): no brackets
# or line breaks, bounded length, so each attempt stops at the next `[`.
_BODY = rf'([^\[\]|\n]{{1,{MAX_WIKILINK_BODY}}})(?:\|[^\[\]\n]{{0,{MAX_WIKILINK_BODY}}})?\]\]'

# Match [[slug]] or [[slug|display text]] — but NOT ![[slug]] (transclusion)
WIKILINK_RE = re.compile(r'(?<!!)\[\[' + _BODY)

# Match ![[slug]] or ![[slug|heading]] (transclusion)
TRANSCLUSION_RE = re.compile(r'!\[\[' + _BODY)

# 前端頁面路由是 /page/:slug，後面可能接 /edit、/versions、?query 或 #heading
_PAGE_PATH_RE = re.compile(r'/page/([^/?#]+)')


def extract_wikilink_slugs(content_md: str) -> set[str]:
    """Extract all referenced slugs from wikilinks and transclusions in markdown."""
    slugs = set()
    # Inside a GFM table the alias pipe is escaped (`[[slug\|text]]`); the
    # table parser drops that backslash before rendering, so drop it here too.
    for m in WIKILINK_RE.finditer(content_md):
        slugs.add(m.group(1).strip().removesuffix("\\").strip())
    for m in TRANSCLUSION_RE.finditer(content_md):
        slugs.add(m.group(1).strip().removesuffix("\\").strip())
    return slugs


def _page_slug_of(href: str) -> str | None:
    site = settings.PUBLIC_BASE_URL.rstrip("/")
    if href.startswith(site + "/page/"):
        href = href[len(site):]
    match = _PAGE_PATH_RE.match(href)
    return unquote(match.group(1)) if match else None


def extract_page_link_slugs(content_md: str) -> set[str]:
    """Slugs of wiki pages that Markdown links in ``content_md`` open, either
    as a site-relative ``/page/<slug>`` or as an absolute URL on this site."""
    slugs = {_page_slug_of(href) for href in link_targets(content_md)}
    slugs.discard(None)
    return slugs


async def parse_and_update_backlinks(db, source_page_id: int, content_md: str):
    """Parse wikilinks and Markdown page links from content and update the
    backlinks table."""
    slugs = extract_wikilink_slugs(content_md) | extract_page_link_slugs(content_md)

    # Remove old backlinks from this source
    await db.execute("DELETE FROM backlinks WHERE source_page_id = ?", (source_page_id,))

    if not slugs:
        return

    # Resolve slugs to page IDs. We deliberately DO NOT skip soft-deleted
    # targets here: if a linked page is currently in the trash and the source
    # page is re-saved, dropping the backlink would lose it permanently —
    # restoring the target only rebuilds ITS outgoing links, not inbound ones.
    # Keeping the row is safe because every read path (backlinks panel, graph)
    # filters deleted pages, and the ON DELETE CASCADE FKs clean it up if the
    # target is ever purged.
    placeholders = ",".join("?" for _ in slugs)
    rows = await db.execute_fetchall(
        f"SELECT id, slug FROM pages WHERE slug IN ({placeholders})",
        list(slugs),
    )

    for row in rows:
        target_id = row["id"]
        if target_id != source_page_id:  # no self-links
            await db.execute(
                "INSERT OR IGNORE INTO backlinks (source_page_id, target_page_id) VALUES (?, ?)",
                (source_page_id, target_id),
            )

