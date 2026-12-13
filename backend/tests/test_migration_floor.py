"""Databases older than 0.1.11 can no longer be upgraded: the migrations before
1.0 are gone, so startup refuses them instead of half-migrating."""
import aiosqlite
import pytest

from app.database import SCHEMA_SQL
from app.migrations import DatabaseTooOld, pending_migrations, run_migrations


async def _open(schema=SCHEMA_SQL):
    db = await aiosqlite.connect(":memory:")
    db.row_factory = aiosqlite.Row
    for statement in schema.split(";"):
        if statement.strip():
            await db.execute(statement)
    await db.commit()
    return db


async def _record(db, versions):
    await db.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations ("
        "version INTEGER PRIMARY KEY, name TEXT NOT NULL, "
        "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    )
    await db.executemany(
        "INSERT INTO schema_migrations (version, name) VALUES (?, 'old')",
        [(v,) for v in versions],
    )
    await db.commit()


async def _ledger(db):
    rows = await db.execute_fetchall("SELECT version FROM schema_migrations")
    return {r["version"] for r in rows}


# 0.1.10 的資料庫只跑到 v12
_V0_1_10 = range(1, 13)
# 還沒有 ledger 的版本（0.0.x）：api_tokens 沒有 v17 加的 scope 欄位
_PRE_LEDGER_SCHEMA = """
CREATE TABLE pages (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, content_md TEXT);
CREATE TABLE api_tokens (id INTEGER PRIMARY KEY, user_id INTEGER, token_hash TEXT)
"""


@pytest.mark.asyncio
async def test_a_database_from_before_0_1_11_is_refused_and_left_untouched():
    db = await _open()
    try:
        await _record(db, _V0_1_10)
        with pytest.raises(DatabaseTooOld, match="1.4.0"):
            await run_migrations(db)
        assert await _ledger(db) == set(_V0_1_10)
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_a_database_from_before_the_ledger_is_refused():
    db = await _open(_PRE_LEDGER_SCHEMA)
    try:
        with pytest.raises(DatabaseTooOld):
            await run_migrations(db)
        assert await _ledger(db) == set()
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_the_pre_upgrade_check_refuses_an_old_database_before_anything_runs():
    db = await _open()
    try:
        await _record(db, _V0_1_10)
        with pytest.raises(DatabaseTooOld):
            await pending_migrations(db)
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_the_pre_upgrade_check_refuses_a_database_from_before_the_ledger():
    db = await _open(_PRE_LEDGER_SCHEMA)
    try:
        with pytest.raises(DatabaseTooOld):
            await pending_migrations(db)
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_a_database_from_0_1_11_still_gets_the_later_migrations():
    db = await _open()
    try:
        await _record(db, range(1, 19))
        applied = await run_migrations(db)
        assert min(applied) == 19
        assert await run_migrations(db) == []
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_a_new_database_boots_twice():
    db = await _open()
    try:
        await run_migrations(db)
        assert await run_migrations(db) == []
    finally:
        await db.close()
