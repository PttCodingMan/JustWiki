import json

import aiosqlite

from app.migrations.schema import column_exists


async def _setting_json(db: aiosqlite.Connection, key: str):
    rows = await db.execute_fetchall("SELECT value FROM site_settings WHERE key = ?", (key,))
    if not rows:
        return None
    try:
        return json.loads(rows[0]["value"])
    except ValueError:
        return None


async def migrate(db: aiosqlite.Connection) -> None:
    """內建導覽不再隨每個 wiki 種下：導覽頁變成一般頁面，使用說明只留在 demo。

    各語言導覽的根頁面（原 guide_home_slugs）成為該語言的歡迎信（welcome_page_slugs），
    頁面本身的內容、版本、留言、標籤和位置都不動。導覽專用的紀錄與 pages.is_guide 欄位移除。
    """
    homes = await _setting_json(db, "guide_home_slugs")
    if isinstance(homes, dict):
        await db.execute(
            "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('welcome_page_slugs', ?)",
            (json.dumps(homes, ensure_ascii=False),),
        )
    await db.execute("DELETE FROM site_settings WHERE key IN ('guide_home_slugs', 'guide_pages')")
    if await column_exists(db, "pages", "is_guide"):
        await db.execute("ALTER TABLE pages DROP COLUMN is_guide")
