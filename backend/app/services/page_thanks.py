"""頁面道謝：讀者向頁面作者（``pages.created_by``）道謝。

讀者只知道自己謝過沒有；誰謝過的名單只給作者看，頁面上不公開任何數字。
"""


async def get_page_thanks(db, page: dict, user: dict) -> dict | None:
    """``user`` 在 ``page`` 上看到的道謝摘要；訪客或頁面沒有作者時回 None。"""
    if user.get("anonymous") or page.get("created_by") is None:
        return None
    mine = await db.execute_fetchall(
        "SELECT 1 FROM page_thanks WHERE user_id = ? AND page_id = ?",
        (user["id"], page["id"]),
    )
    summary: dict = {"thanked_by_me": bool(mine)}
    if user["id"] != page["created_by"]:
        return summary
    rows = await db.execute_fetchall(
        """SELECT u.id, u.username, u.display_name, t.page_version, t.created_at
           FROM page_thanks t
           JOIN users u ON u.id = t.user_id
           WHERE t.page_id = ?
           ORDER BY t.created_at, t.rowid""",
        (page["id"],),
    )
    summary["count"] = len(rows)
    summary["users"] = [dict(r) for r in rows]
    return summary
