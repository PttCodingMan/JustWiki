"""Link health checks over the pages a user can read, for MCP lint tools.

Everything is judged from the caller's point of view: a page they cannot
read neither counts as linking somewhere nor as an existing link target, so
the results reveal nothing about pages hidden from them.
"""
import asyncio

from app.services.acl import build_id_clause, list_readable_page_ids
from app.services.markdown_text import wikilink_targets
from app.services.page_trash import list_live_descendants
from app.services.wikilink import extract_page_link_slugs


async def _pages_in_scope(db, readable: set[int], under_id: int | None) -> set[int]:
    """Readable live pages below ``under_id`` (not the page itself), or the
    whole readable wiki for ``None``."""
    if under_id is None:
        return set(readable)
    return {p["id"] for p in await list_live_descendants(db, under_id)} & readable


async def find_orphan_pages(db, user: dict, under_id: int | None) -> list[dict]:
    """Pages in scope that no readable live page links to.

    A blog's posts are not orphans: the blog page lists them."""
    readable = await list_readable_page_ids(db, user)
    scope = await _pages_in_scope(db, readable, under_id)
    scope_clause, scope_params = build_id_clause(scope, column="p.id")
    source_clause, source_params = build_id_clause(readable, column="b.source_page_id")
    rows = await db.execute_fetchall(
        f"""SELECT p.id, p.slug, p.title FROM pages p
           WHERE {scope_clause}
             AND NOT EXISTS (
                 SELECT 1 FROM pages blog WHERE blog.id = p.parent_id AND blog.is_blog = 1
             )
             AND NOT EXISTS (
                 SELECT 1 FROM backlinks b
                 WHERE b.target_page_id = p.id AND {source_clause}
             )
           ORDER BY p.title""",
        scope_params + source_params,
    )
    return [dict(r) for r in rows]


def _broken_links(pages: list[dict], existing_slugs: set[str]) -> list[dict]:
    links = []
    for page in pages:
        content = page["content_md"]
        targets = set(wikilink_targets(content)) | extract_page_link_slugs(content)
        for target in sorted(targets - existing_slugs):
            links.append({"source_slug": page["slug"], "source_title": page["title"], "target_slug": target})
    return links


async def find_broken_links(db, user: dict, under_id: int | None) -> list[dict]:
    """Links in pages in scope whose target is not a readable live page."""
    readable = await list_readable_page_ids(db, user)
    scope = await _pages_in_scope(db, readable, under_id)
    scope_clause, scope_params = build_id_clause(scope)
    readable_clause, readable_params = build_id_clause(readable)
    pages = [dict(r) for r in await db.execute_fetchall(
        f"SELECT slug, title, content_md FROM pages WHERE {scope_clause} ORDER BY title, slug",
        scope_params,
    )]
    existing_slugs = {r["slug"] for r in await db.execute_fetchall(
        f"SELECT slug FROM pages WHERE {readable_clause}", readable_params,
    )}
    # Parsing every page's Markdown is CPU-bound; keep it off the event loop
    # that the single worker serves every request from.
    return await asyncio.to_thread(_broken_links, pages, existing_slugs)
