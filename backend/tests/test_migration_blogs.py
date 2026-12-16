"""升級路徑：頁面多了部落格標記和發布日期，既有頁面不是部落格、沒有另外的發布日期。"""
import os
import tempfile

import aiosqlite

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


async def test_upgrade_adds_blogs_and_publish_dates_to_existing_pages():
    version = next(v for v, name, _ in MIGRATIONS if name == "blogs")
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        db = await aiosqlite.connect(path)
        db.row_factory = aiosqlite.Row
        try:
            for statement in SCHEMA_SQL.split(";"):
                if statement.strip():
                    await db.execute(statement)
            await run_migrations(db)
            # 倒回這個 migration 之前的資料庫
            await db.execute("ALTER TABLE pages DROP COLUMN is_blog")
            await db.execute("ALTER TABLE pages DROP COLUMN published_at")
            await db.execute("INSERT INTO pages (slug, title, content_md) VALUES ('Abcdefgh', 'Old', 'text')")
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            await db.commit()

            applied = await run_migrations(db)

            assert version in applied
            row = (await db.execute_fetchall("SELECT is_blog, published_at FROM pages WHERE slug = 'Abcdefgh'"))[0]
            assert (row["is_blog"], row["published_at"]) == (0, None)
        finally:
            await db.close()
    finally:
        os.remove(path)
