import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """部落格：頁面可以標成部落格，它底下的葉子是文章；文章可以另外指定發布日期。

    發布日期沒指定的文章以建立時間排序，所以既有頁面不用補值。
    """
    if not await column_exists(db, "pages", "is_blog"):
        await db.execute("ALTER TABLE pages ADD COLUMN is_blog INTEGER NOT NULL DEFAULT 0")
    if not await column_exists(db, "pages", "published_at"):
        await db.execute("ALTER TABLE pages ADD COLUMN published_at TIMESTAMP")
    await db.commit()
