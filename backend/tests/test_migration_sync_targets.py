"""升級路徑：sync_targets 表與 diagrams.sync_key。"""
import os
import tempfile

import aiosqlite

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


async def test_existing_diagrams_get_distinct_sync_keys_after_upgrade():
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
            await db.execute("DROP INDEX idx_diagrams_sync_key")
            await db.execute("ALTER TABLE diagrams DROP COLUMN sync_key")
            await db.execute("DROP TABLE sync_targets")
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            for name in ("one", "two"):
                await db.execute("INSERT INTO diagrams (name, xml_data) VALUES (?, '<mxfile/>')", (name,))
            await db.commit()

            applied = await run_migrations(db)

            assert version in applied
            keys = [r["sync_key"] for r in await db.execute_fetchall("SELECT sync_key FROM diagrams")]
            assert len(keys) == 2 and all(keys) and keys[0] != keys[1]
            await db.execute(
                "INSERT INTO sync_targets (name, remote, branch, scope_kind) "
                "VALUES ('docs', 'https://git.example.com/docs.git', 'main', 'public')"
            )
        finally:
            await db.close()
    finally:
        os.remove(path)
