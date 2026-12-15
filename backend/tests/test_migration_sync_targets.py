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


async def test_upgrade_keeps_existing_targets_on_page_files():
    version = next(v for v, name, _ in MIGRATIONS if name == "sync_target_static_site")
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
            # 倒回這個 migration 之前的資料庫：sync_targets 還沒有 format 和 site_url
            await db.execute("DROP TABLE sync_targets")
            await db.execute(
                """CREATE TABLE sync_targets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, remote TEXT NOT NULL,
                    branch TEXT NOT NULL DEFAULT 'main', token TEXT,
                    scope_kind TEXT NOT NULL CHECK (scope_kind IN ('subtree', 'public')), scope_slug TEXT,
                    interval_hours INTEGER NOT NULL DEFAULT 24, enabled INTEGER NOT NULL DEFAULT 0,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE (remote, branch))"""
            )
            await db.execute(
                "INSERT INTO sync_targets (name, remote, branch, scope_kind) "
                "VALUES ('docs', 'https://git.example.com/docs.git', 'main', 'public')"
            )
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            await db.commit()

            applied = await run_migrations(db)

            assert version in applied
            row = (await db.execute_fetchall("SELECT format, site_url FROM sync_targets"))[0]
            assert (row["format"], row["site_url"]) == ("jw", None)
        finally:
            await db.close()
    finally:
        os.remove(path)
