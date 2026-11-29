"""Read queries over pages, filtered by what the caller may read.

Shared by the REST routers and the MCP tools so both apply the same ACL
filtering.
"""
from app.services.acl import build_id_clause, list_readable_page_ids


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
