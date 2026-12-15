import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """同步目標可以推靜態網站：輸出格式和網站網址。既有的目標維持 jw 頁面檔。"""
    if not await column_exists(db, "sync_targets", "format"):
        await db.execute(
            "ALTER TABLE sync_targets ADD COLUMN format TEXT NOT NULL DEFAULT 'jw' "
            "CHECK (format IN ('jw', 'static'))"
        )
    if not await column_exists(db, "sync_targets", "site_url"):
        await db.execute("ALTER TABLE sync_targets ADD COLUMN site_url TEXT")
    await db.commit()
