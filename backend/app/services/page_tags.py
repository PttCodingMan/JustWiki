"""Page tags, shared by the tags router and MCP tools.

Raises HTTPException for validation errors so the REST routes can pass them
straight through. Callers check write permission on the page first.
"""
from fastapi import HTTPException

from app.database import write_transaction
from app.services.acl import list_readable_page_ids


def clean_tag_name(name: str) -> str:
    cleaned = name.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Tag name required")
    return cleaned


async def list_page_tags(db, page_id: int) -> list[dict]:
    rows = await db.execute_fetchall(
        """SELECT t.name FROM tags t
           JOIN page_tags pt ON pt.tag_id = t.id
           WHERE pt.page_id = ?
           ORDER BY t.name""",
        (page_id,),
    )
    return [dict(r) for r in rows]


async def _link_tag(db, page_id: int, name: str) -> int:
    existing = await db.execute_fetchall("SELECT id FROM tags WHERE name = ?", (name,))
    if existing:
        tag_id = existing[0]["id"]
    else:
        cursor = await db.execute("INSERT INTO tags (name) VALUES (?)", (name,))
        tag_id = cursor.lastrowid
    await db.execute(
        "INSERT OR IGNORE INTO page_tags (page_id, tag_id) VALUES (?, ?)",
        (page_id, tag_id),
    )
    return tag_id


async def _drop_unused_tag(db, tag_id: int) -> None:
    await db.execute(
        "DELETE FROM tags WHERE id = ? AND NOT EXISTS (SELECT 1 FROM page_tags WHERE tag_id = ?)",
        (tag_id, tag_id),
    )


async def add_page_tag(db, page_id: int, name: str) -> dict:
    name = clean_tag_name(name)
    async with write_transaction(db):
        await _link_tag(db, page_id, name)
    return {"name": name}


async def remove_page_tag(db, page_id: int, name: str) -> None:
    # 只在這個頁面的標籤中找：全域查詢會讓有寫入權的人用 404 與否探測
    # 他看不到的頁面上有哪些標籤。
    tag = await db.execute_fetchall(
        """SELECT t.id FROM tags t
           JOIN page_tags pt ON pt.tag_id = t.id
           WHERE pt.page_id = ? AND t.name = ?""",
        (page_id, name),
    )
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    tag_id = tag[0]["id"]

    async with write_transaction(db):
        await db.execute(
            "DELETE FROM page_tags WHERE page_id = ? AND tag_id = ?",
            (page_id, tag_id),
        )
        # Clean up orphan tags (tags with no pages) in the same transaction so
        # a crash between unlink and orphan-cleanup can't leave dangling rows.
        await _drop_unused_tag(db, tag_id)


async def set_page_tags(db, page_id: int, names: list[str]) -> list[str]:
    """Replace the page's tags with ``names`` and return the resulting tag
    names in display order."""
    wanted = {clean_tag_name(n) for n in names}
    async with write_transaction(db):
        previous = await db.execute_fetchall(
            "SELECT tag_id FROM page_tags WHERE page_id = ?", (page_id,)
        )
        await db.execute("DELETE FROM page_tags WHERE page_id = ?", (page_id,))
        for name in wanted:
            await _link_tag(db, page_id, name)
        for tag in previous:
            await _drop_unused_tag(db, tag["tag_id"])
    return [t["name"] for t in await list_page_tags(db, page_id)]


async def list_tags(db, user: dict) -> list[dict]:
    """Every tag on a live page ``user`` can read, with how many such pages
    carry it."""
    # Filter tag counts by readability so the global tag list doesn't leak
    # how many private pages carry each tag (e.g. `confidential`, `legal`).
    # Admins (and admin-bypass) read everything.
    readable = await list_readable_page_ids(db, user)
    if not readable:
        # No readable pages → every count would be 0; still return tag names
        # if any have at least one live page (admin only path is above, so
        # for a viewer with no readable pages we just return an empty list).
        return []

    placeholders = ",".join("?" * len(readable))
    rows = await db.execute_fetchall(
        f"""SELECT t.name, COUNT(p.id) as page_count
           FROM tags t
           LEFT JOIN page_tags pt ON pt.tag_id = t.id
           LEFT JOIN pages p
                  ON p.id = pt.page_id
                 AND p.deleted_at IS NULL
                 AND p.id IN ({placeholders})
           GROUP BY t.id, t.name
           HAVING COUNT(p.id) > 0
           ORDER BY t.name""",
        list(readable),
    )
    return [dict(r) for r in rows]


async def names_by_page(db, page_ids: list[int]) -> dict[int, list[str]]:
    """{page id: sorted tag names} for the given pages; pages without tags are left out."""
    from app.services.acl import build_id_clause

    tags: dict[int, list[str]] = {}
    if not page_ids:
        return tags
    clause, params = build_id_clause(page_ids, column="pt.page_id")
    for row in await db.execute_fetchall(
        f"SELECT pt.page_id, t.name FROM page_tags pt JOIN tags t ON t.id = pt.tag_id WHERE {clause}",
        params,
    ):
        tags.setdefault(row["page_id"], []).append(row["name"])
    return {k: sorted(v) for k, v in tags.items()}
