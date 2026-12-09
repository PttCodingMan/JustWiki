"""升級路徑：sync_targets 表。"""
import os
import tempfile

import aiosqlite

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


async def test_upgrade_creates_the_sync_targets_table():
    version = next(v for v, name, _ in MIGRATIONS if name == "sync_targets")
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
            await db.execute("DROP TABLE sync_targets")
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            await db.commit()

            applied = await run_migrations(db)

            assert version in applied
            await db.execute(
                "INSERT INTO sync_targets (name, remote, branch, scope_kind) "
                "VALUES ('docs', 'https://git.example.com/docs.git', 'main', 'public')"
            )
        finally:
            await db.close()
    finally:
        os.remove(path)
