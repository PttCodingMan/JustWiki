"""Upgrade path from the sessions_revoked_at timestamp to a session generation."""
import shutil
from pathlib import Path

import aiosqlite

from app.migrations import run_migrations

FIXTURE = Path(__file__).parent / "fixtures" / "upgrade" / "v0.1.11" / "just-wiki.db"


async def test_users_revoked_before_the_upgrade_stay_revoked(tmp_path):
    path = tmp_path / "old.db"
    shutil.copy(FIXTURE, path)
    async with aiosqlite.connect(path) as db:
        db.row_factory = aiosqlite.Row
        await run_migrations(db)
        # 0.1.11 之前的資料庫：只有撤銷時間戳記
        await db.execute("ALTER TABLE users DROP COLUMN session_gen")
        await db.execute("ALTER TABLE users ADD COLUMN sessions_revoked_at INTEGER")
        await db.execute("UPDATE users SET sessions_revoked_at = 1700000000 WHERE username = 'bob'")
        await db.execute("DELETE FROM schema_migrations WHERE name = 'session_generation'")
        await db.commit()

        await run_migrations(db)

        rows = {r["username"]: r["session_gen"] for r in await db.execute_fetchall(
            "SELECT username, session_gen FROM users")}
        assert rows["bob"] == 1
        assert rows["alice"] == 0
        columns = {r["name"] for r in await db.execute_fetchall("PRAGMA table_info(users)")}
        assert "sessions_revoked_at" not in columns
