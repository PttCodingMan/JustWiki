"""Upgrade path for the api_tokens.scope column."""
import os
import tempfile

import aiosqlite
import pytest

from app.database import SCHEMA_SQL
from app.migrations import MIGRATIONS, run_migrations


@pytest.mark.asyncio
async def test_existing_tokens_keep_write_scope_after_upgrade():
    scope_version = next(v for v, name, _ in MIGRATIONS if name == "api_token_scope")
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
            # Rewind to a database from before the scope column existed.
            await db.execute("ALTER TABLE api_tokens DROP COLUMN scope")
            await db.execute("DELETE FROM schema_migrations WHERE version = ?", (scope_version,))
            await db.execute(
                "INSERT INTO users (id, username, password_hash) VALUES (1, 'legacy', 'x')"
            )
            await db.execute(
                "INSERT INTO api_tokens (user_id, name, token_hash) VALUES (1, 'old', 'hash')"
            )
            await db.commit()

            applied = await run_migrations(db)

            assert scope_version in applied
            rows = await db.execute_fetchall("SELECT scope FROM api_tokens WHERE name = 'old'")
            assert rows[0]["scope"] == "write"
            assert scope_version not in await run_migrations(db)
        finally:
            await db.close()
    finally:
        os.remove(path)
