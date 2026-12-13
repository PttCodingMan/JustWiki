"""A failing migration leaves the ledger untouched."""
import aiosqlite
import pytest

from app import migrations
from app.database import SCHEMA_SQL
from app.migrations import run_migrations


async def _open_fresh():
    db = await aiosqlite.connect(":memory:")
    db.row_factory = aiosqlite.Row
    for statement in SCHEMA_SQL.split(";"):
        if statement.strip():
            await db.execute(statement)
    return db


@pytest.mark.asyncio
async def test_failing_migration_is_not_recorded_and_reraises(monkeypatch):
    db = await _open_fresh()
    try:
        await run_migrations(db)  # bring the fresh DB fully up to date

        async def _boom(conn):
            await conn.execute("CREATE TABLE half_applied (x INTEGER)")
            raise RuntimeError("migration exploded")

        monkeypatch.setattr(
            migrations, "MIGRATIONS", [*migrations.MIGRATIONS, (999, "boom", _boom)]
        )
        with pytest.raises(RuntimeError, match="migration exploded"):
            await run_migrations(db)

        rows = await db.execute_fetchall(
            "SELECT 1 FROM schema_migrations WHERE version = 999"
        )
        assert rows == []
    finally:
        await db.close()
