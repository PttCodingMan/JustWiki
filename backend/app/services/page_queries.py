"""Read queries over pages, filtered by what the caller may read.

Shared by the REST routers and the MCP tools so both apply the same ACL
filtering.
"""
import asyncio
import difflib

from fastapi import HTTPException

from app.database import fetch_one_or_404
from app.services.acl import MAX_PAGE_ANCESTORS, build_id_clause, list_readable_page_ids


async def fetch_page_detail(db, page_id: int) -> dict:
    """The `pages` row plus the creator's username and display name."""
    rows = await db.execute_fetchall(
        """SELECT p.*, u.username AS author_username,
                  CASE WHEN u.display_name IS NOT NULL AND u.display_name != '' THEN u.display_name ELSE u.username END AS author_name
           FROM pages p
           LEFT JOIN users u ON u.id = p.created_by
           WHERE p.id = ?""",
        (page_id,),
    )
    return dict(rows[0])


async def list_child_pages(db, user: dict, parent_id: int | None) -> list[dict]:
    """Readable children of ``parent_id``; ``None`` lists the top level.

    The top level also holds pages whose parent the user cannot read, the
    same promotion the page tree does, so no readable page is unreachable.
    """
    readable = await list_readable_page_ids(db, user)
    id_clause, id_params = build_id_clause(readable)
    if parent_id is None:
        parent_clause, parent_params = build_id_clause(readable, column="parent_id")
        where = f"(parent_id IS NULL OR NOT {parent_clause})"
        params = parent_params
    else:
        where = "parent_id = ?"
        params = [parent_id]
    rows = await db.execute_fetchall(
        f"SELECT * FROM pages WHERE {where} AND deleted_at IS NULL AND {id_clause} "
        f"ORDER BY sort_order, title",
        params + id_params,
    )
    return [dict(r) for r in rows]


async def list_ancestor_titles(db, user: dict, page_ids: list[int]) -> dict[int, list[str]]:
    """Titles of each page's ancestors, outermost first. Ancestors the user
    cannot read are left out, since a page can be readable under a restricted
    parent."""
    readable = await list_readable_page_ids(db, user)
    id_clause, id_params = build_id_clause(page_ids)
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE chain(page_id, ancestor_id, depth) AS (
               SELECT id, parent_id, 1 FROM pages WHERE {id_clause}
               UNION ALL
               SELECT c.page_id, p.parent_id, c.depth + 1
               FROM chain c JOIN pages p ON p.id = c.ancestor_id
               WHERE c.depth < {MAX_PAGE_ANCESTORS}
             )
             SELECT c.page_id, p.id, p.title
             FROM chain c JOIN pages p ON p.id = c.ancestor_id
             ORDER BY c.depth DESC""",
        id_params,
    )
    titles: dict[int, list[str]] = {page_id: [] for page_id in page_ids}
    for row in rows:
        if row["id"] in readable:
            titles[row["page_id"]].append(row["title"])
    return titles


async def list_backlinks(db, user: dict, page_id: int) -> list[dict]:
    """Readable pages that link to ``page_id``."""
    readable = await list_readable_page_ids(db, user)
    id_clause, id_params = build_id_clause(readable, column="p.id")
    rows = await db.execute_fetchall(
        f"""SELECT p.id, p.slug, p.title
           FROM backlinks b
           JOIN pages p ON p.id = b.source_page_id
           WHERE b.target_page_id = ? AND p.deleted_at IS NULL AND {id_clause}
           ORDER BY p.title""",
        [page_id] + id_params,
    )
    return [dict(r) for r in rows]


async def list_page_versions(db, page_id: int, page: int, per_page: int) -> dict:
    """One page of ``page_id``'s saved earlier versions, newest first.

    A saved version is the page as it was before an edit replaced it:
    ``edited_by`` and ``edited_at`` say who replaced it and when.
    """
    offset = (page - 1) * per_page
    count_row = await db.execute_fetchall(
        "SELECT COUNT(*) as cnt FROM page_versions WHERE page_id = ?", (page_id,)
    )
    total = count_row[0]["cnt"]

    versions = await db.execute_fetchall(
        """SELECT v.id, v.version_num, v.title, v.edited_by, v.edited_at, u.username, u.display_name
           FROM page_versions v
           LEFT JOIN users u ON u.id = v.edited_by
           WHERE v.page_id = ?
           ORDER BY v.version_num DESC
           LIMIT ? OFFSET ?""",
        (page_id, per_page, offset),
    )
    # Carry the page's current version number so the revert UI can pass
    # base_version back without an extra round-trip.
    page_rows = await db.execute_fetchall(
        "SELECT title, version FROM pages WHERE id = ?", (page_id,)
    )
    return {
        "versions": [dict(v) for v in versions],
        "page_title": page_rows[0]["title"] if page_rows else None,
        "page_version": page_rows[0]["version"] if page_rows else None,
        "total": total,
        "page": page,
        "per_page": per_page,
    }


async def fetch_page_version(db, page_id: int, num: int) -> dict:
    return dict(await fetch_one_or_404(
        db,
        """SELECT v.*, u.username, u.display_name FROM page_versions v
           LEFT JOIN users u ON u.id = v.edited_by
           WHERE v.page_id = ? AND v.version_num = ?""",
        (page_id, num),
        "Version not found",
    ))


# difflib's matching is quadratic in the worst case, so versions bigger than
# this are refused rather than tying up the server.
MAX_DIFF_LINES = 20_000


async def fetch_version_text(db, page: dict, num: int) -> dict:
    """Title and Markdown of ``page`` at version ``num``: a saved earlier
    version, or the current content when ``num`` is the page's version."""
    if num == page["version"]:
        return {"title": page["title"], "content_md": page["content_md"]}
    return dict(await fetch_one_or_404(
        db, "SELECT title, content_md FROM page_versions WHERE page_id = ? AND version_num = ?",
        (page["id"], num), "Version not found",
    ))


async def diff_page_versions(db, page: dict, v1: int, v2: int) -> dict:
    """Both versions' text and a unified diff from ``v1`` to ``v2``."""
    old = await fetch_version_text(db, page, v1)
    new = await fetch_version_text(db, page, v2)
    old_lines = old["content_md"].splitlines(keepends=True)
    new_lines = new["content_md"].splitlines(keepends=True)
    if len(old_lines) + len(new_lines) > MAX_DIFF_LINES:
        raise HTTPException(status_code=413, detail="These versions are too large to compare")
    diff = await asyncio.to_thread(
        lambda: "".join(difflib.unified_diff(old_lines, new_lines, fromfile=f"v{v1}", tofile=f"v{v2}"))
    )
    return {
        "v1": {"num": v1, "title": old["title"], "content_md": old["content_md"]},
        "v2": {"num": v2, "title": new["title"], "content_md": new["content_md"]},
        "diff": diff,
    }
