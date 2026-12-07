"""升級路徑：既有頁面裡的站內 Markdown 連結補進 backlinks。"""
import os
import tempfile

import aiosqlite

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


async def test_existing_markdown_links_become_backlinks_after_upgrade():
    version = next(v for v, name, _ in MIGRATIONS if name == "markdown_link_backlinks")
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
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            await db.execute("INSERT INTO pages (id, slug, title, content_md) VALUES (1, 'target01', 'Target', '')")
            await db.execute(
                "INSERT INTO pages (id, slug, title, content_md) "
                "VALUES (2, 'source01', 'Source', '[target](/page/target01)')"
            )
            await db.commit()

            applied = await run_migrations(db)

            assert version in applied
            rows = await db.execute_fetchall("SELECT source_page_id, target_page_id FROM backlinks")
            assert [(r["source_page_id"], r["target_page_id"]) for r in rows] == [(2, 1)]
        finally:
            await db.close()
    finally:
        os.remove(path)
