"""Queries behind deleting a page together with its subtree."""


async def list_live_descendants(db, page_id: int) -> list[dict]:
    """Every non-deleted page below `page_id`, at any depth.

    Stops at pages already in the trash: they went there as their own item
    and keep it.
    """
    # UNION (not UNION ALL) so a corrupt parent_id cycle can't recurse forever.
    rows = await db.execute_fetchall(
        """WITH RECURSIVE subtree(id) AS (
               SELECT id FROM pages WHERE parent_id = ? AND deleted_at IS NULL
               UNION
               SELECT p.id FROM pages p JOIN subtree s ON p.parent_id = s.id
               WHERE p.deleted_at IS NULL
           )
           SELECT p.id, p.created_by FROM pages p JOIN subtree s ON p.id = s.id""",
        (page_id,),
    )
    return [dict(r) for r in rows if r["id"] != page_id]
