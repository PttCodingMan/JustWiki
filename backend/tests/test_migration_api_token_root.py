"""Upgrade path for the api_tokens.root_page_id column."""
import os
import tempfile

import aiosqlite
import pytest

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


@pytest.mark.asyncio
async def test_existing_tokens_stay_unrestricted_after_upgrade():
    root_version = next(v for v, name, _ in MIGRATIONS if name == "api_token_root")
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
            # Rewind to a database from before the root column existed.
            await db.execute("ALTER TABLE api_tokens DROP COLUMN root_page_id")
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (root_version,))
            await db.execute(
                "INSERT INTO users (id, username, password_hash) VALUES (1, 'legacy', 'x')"
            )
            await db.execute(
                "INSERT INTO api_tokens (user_id, name, token_hash) VALUES (1, 'old', 'hash')"
            )
            await db.commit()

            applied = await run_migrations(db)

            assert root_version in applied
            rows = await db.execute_fetchall("SELECT root_page_id FROM api_tokens WHERE name = 'old'")
            assert rows[0]["root_page_id"] is None
            assert root_version not in await run_migrations(db)
        finally:
            await db.close()
    finally:
        os.remove(path)
