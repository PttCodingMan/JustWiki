"""Upgrade paths of the early ALTER-style migrations, the m014 slug-collision
retry, and a failing migration leaving the ledger untouched."""
import aiosqlite
import pytest

from app import migrations
from app.database import SCHEMA_SQL
from app.migrations import run_migrations

# Columns added by migrations 001–008, i.e. what a pre-migration DB lacked.
_LEGACY_DROPS = {
    "users": ["display_name", "email", "deleted_at", "original_username"],
    "pages": ["version", "deleted_at", "is_public"],
    "api_tokens": ["prefix", "expires_at", "revoked_at"],
}


async def _open_fresh():
    db = await aiosqlite.connect(":memory:")
    db.row_factory = aiosqlite.Row
    for statement in SCHEMA_SQL.split(";"):
        if statement.strip():
            await db.execute(statement)
    return db


async def _columns(db, table):
    return {r["name"] for r in await db.execute_fetchall(f'PRAGMA table_info("{table}")')}


async def _make_legacy(db):
    """Strip the current schema back to its pre-migration shape."""
    for r in await db.execute_fetchall(
        "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL"
    ):
        await db.execute(f'DROP INDEX "{r["name"]}"')
    await db.execute("DROP TABLE auth_identities")
    for table, cols in _LEGACY_DROPS.items():
        for col in cols:
            await db.execute(f'ALTER TABLE "{table}" DROP COLUMN {col}')
    # groups.ldap_dn is UNIQUE and can't be dropped; rebuild the table.
    await db.execute("DROP TABLE groups")
    await db.execute(
        """CREATE TABLE groups (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               name TEXT UNIQUE NOT NULL,
               description TEXT DEFAULT '',
               created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"""
    )
    await db.commit()


@pytest.mark.asyncio
async def test_legacy_db_gets_early_migrations_applied():
    db = await _open_fresh()
    try:
        await _make_legacy(db)
        await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES ('old', 'h', 'editor')"
        )
        await db.execute(
            "INSERT INTO pages (slug, title, content_md) VALUES ('0123abcd', 'Old', 'x')"
        )
        await db.commit()

        applied = await run_migrations(db)

        # 010 and 012 artifacts still exist, so the ledger backfill skips them;
        # 001–008 must actually run on this upgrade. The current schema no
        # longer has 009/011's page columns (019 drops them), so those run too.
        assert {1, 2, 3, 4, 5, 6, 7, 8, 9, 11} <= set(applied)
        assert not {10, 12} & set(applied)
        assert not {"page_type", "mindmap_layout"} & await _columns(db, "pages")

        assert {"display_name", "email", "deleted_at", "original_username"} <= await _columns(db, "users")
        assert {"version", "deleted_at", "is_public"} <= await _columns(db, "pages")
        assert "ldap_dn" in await _columns(db, "groups")
        assert {"prefix", "expires_at", "revoked_at"} <= await _columns(db, "api_tokens")
        assert "user_id" in await _columns(db, "auth_identities")

        # Defaults backfill existing rows.
        user = (await db.execute_fetchall("SELECT display_name, email FROM users"))[0]
        assert (user["display_name"], user["email"]) == ("", "")
        page = (await db.execute_fetchall("SELECT version, is_public, deleted_at FROM pages"))[0]
        assert (page["version"], page["is_public"], page["deleted_at"]) == (1, 0, None)

        indexes = {
            r["name"]
            for r in await db.execute_fetchall("SELECT name FROM sqlite_master WHERE type='index'")
        }
        assert {"idx_auth_identities_user", "idx_groups_ldap_dn"} <= indexes

        # Partial unique index: NULL DNs may repeat, real DNs may not.
        await db.execute("INSERT INTO groups (name) VALUES ('m1')")
        await db.execute("INSERT INTO groups (name) VALUES ('m2')")
        await db.execute("INSERT INTO groups (name, ldap_dn) VALUES ('l1', 'cn=x')")
        with pytest.raises(Exception):
            await db.execute("INSERT INTO groups (name, ldap_dn) VALUES ('l2', 'cn=x')")

        # Every migration is now in the ledger; a rerun is a no-op.
        ledger = {r["version"] for r in await db.execute_fetchall("SELECT version FROM schema_migrations")}
        assert ledger == {v for v, _, _ in migrations.MIGRATIONS}
        assert await run_migrations(db) == []
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_m014_retries_when_new_slug_collides(monkeypatch):
    db = await _open_fresh()
    try:
        await db.execute(
            "INSERT INTO pages (slug, title, content_md) VALUES ('0123abcd', 'Hex', '')"
        )
        await db.execute(
            "INSERT INTO pages (slug, title, content_md) VALUES ('legacy-title', 'Legacy', '')"
        )
        await db.commit()

        candidates = iter(["0123abcd", "0123abcd", "Zq9Xw2Lm"])
        monkeypatch.setattr(migrations, "new_page_slug", lambda: next(candidates))

        await migrations._m014_hex_page_slugs(db)

        slugs = {
            r["title"]: r["slug"]
            for r in await db.execute_fetchall("SELECT title, slug FROM pages")
        }
        assert slugs == {"Hex": "0123abcd", "Legacy": "Zq9Xw2Lm"}
    finally:
        await db.close()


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
