"""Versioned schema migrations for JustWiki.

Why not Alembic: JustWiki's core pitch is "single SQLite file, no external
deps." Alembic would add a CLI, a versions/ directory, an alembic.ini, and a
separate `alembic upgrade head` step in every deploy — extra weight that buys
us very little on a schema this small. Instead we keep the work in-process:
each migration is a module in this package with an async `migrate(db)`,
identified by a monotonically increasing integer version, recorded in
`schema_migrations`, and run once on startup by init_db().

Ground rules:
  * Append-only. Never renumber or rewrite a shipped migration — existing
    deployments have already recorded the version.
  * 舊的 migration 只能從清單前端整批移除，同時把 OLDEST_UPGRADABLE 調到最後
    移除的版本，讓更舊的資料庫在啟動時被拒絕，而不是只升級一半。
  * Each migration must be idempotent at the SQL level (IF NOT EXISTS, column
    probes, etc.) so partial re-runs are safe if a crash happens mid-run.
  * Use `run_migrations` as the single entry point. It returns the list of
    versions applied in this invocation; callers can use that signal to
    decide whether expensive follow-up work (full-text rebuild etc.) is
    needed.
"""
import logging
from typing import Awaitable, Callable

import aiosqlite

from app.migrations import m019_mindmap_pages_to_blocks
from app.migrations import m020_page_deleted_with
from app.migrations import m021_user_email_digest
from app.migrations import m022_comment_threads
from app.migrations import m023_session_generation
from app.migrations import m024_sync_targets
from app.migrations import m025_markdown_link_backlinks
from app.migrations import m026_api_token_root
from app.migrations import m027_guide_read_only
from app.migrations import m028_drawio_to_media
from app.migrations import m029_template_names
from app.migrations import m030_welcome_pages
from app.migrations import m031_sync_target_static_site
from app.migrations import m032_blogs
from app.migrations.schema import column_exists, table_exists

logger = logging.getLogger(__name__)

MigrationFn = Callable[[aiosqlite.Connection], Awaitable[None]]
Migration = tuple[int, str, MigrationFn]


class DatabaseTooOld(RuntimeError):
    """The database predates the oldest version this release can upgrade."""


# New migrations go at the bottom: add an mNNN_<name>.py module with an async
# `migrate(db)` and append it here. Never renumber or edit a shipped migration.
MIGRATIONS: list[Migration] = [
    (19, "mindmap_pages_to_blocks", m019_mindmap_pages_to_blocks.migrate),
    (20, "page_deleted_with", m020_page_deleted_with.migrate),
    (21, "user_email_digest", m021_user_email_digest.migrate),
    (22, "comment_threads", m022_comment_threads.migrate),
    (23, "session_generation", m023_session_generation.migrate),
    (24, "sync_targets", m024_sync_targets.migrate),
    (25, "markdown_link_backlinks", m025_markdown_link_backlinks.migrate),
    (26, "api_token_root", m026_api_token_root.migrate),
    (27, "guide_read_only", m027_guide_read_only.migrate),
    (28, "drawio_to_media", m028_drawio_to_media.migrate),
    (29, "template_names", m029_template_names.migrate),
    (30, "welcome_pages", m030_welcome_pages.migrate),
    (31, "sync_target_static_site", m031_sync_target_static_site.migrate),
    (32, "blogs", m032_blogs.migrate),
]


# ── Post-migration index invariants ────────────────────────────────────────
# These indexes reference columns added by migrations, so they can't live in
# SCHEMA_SQL (which runs first and would hit "no such column" on an upgrade).
# They can't live in the migration bodies either: when a fresh DB boots,
# every migration is detected as pre-applied and skipped, so an index baked
# into a migration body would never run. Treating them as always-ensure
# invariants after migrations is idempotent and covers both paths.
_INDEX_INVARIANTS = (
    "CREATE INDEX IF NOT EXISTS idx_users_deleted ON users(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_pages_deleted ON pages(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_pages_public ON pages(slug) WHERE is_public = 1",
    "CREATE INDEX IF NOT EXISTS idx_pages_deleted_with ON pages(deleted_with_id) "
    "WHERE deleted_with_id IS NOT NULL",
    # Deleting a thread cascades to its replies through parent_id.
    "CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id) "
    "WHERE parent_id IS NOT NULL",
    # SQLite can't express "column-level UNIQUE only when non-NULL" in a
    # plain CREATE TABLE; the partial unique index is the standard workaround
    # and matches what groups.ldap_dn needs.
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_ldap_dn "
    "ON groups(ldap_dn) WHERE ldap_dn IS NOT NULL",
    # ON DELETE CASCADE on auth_identities.user_id would be a full scan
    # without this. Declared in SCHEMA_SQL, but databases upgraded from before
    # the migration ledger had m006 marked as applied and never got it.
    "CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id)",
)


async def _ensure_indexes(db: aiosqlite.Connection) -> None:
    for stmt in _INDEX_INVARIANTS:
        await db.execute(stmt)
    await db.commit()


# ── Runner ─────────────────────────────────────────────────────────────────


async def _ensure_ledger(db: aiosqlite.Connection) -> None:
    await db.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version    INTEGER PRIMARY KEY,
            name       TEXT    NOT NULL,
            applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    await db.commit()


async def _applied_versions(db: aiosqlite.Connection) -> set[int]:
    rows = await db.execute_fetchall("SELECT version FROM schema_migrations")
    return {r["version"] for r in rows}


# 1.0 之前的 migration（v1–v18）已經移除，資料庫至少要跑過 v18（0.1.11）才能從這裡接著升級
OLDEST_UPGRADABLE = 18


async def _require_upgradable(db: aiosqlite.Connection, applied: set[int]) -> None:
    """資料庫比 0.1.11 還舊時丟出 DatabaseTooOld，不讓它只跑一半的升級。

    ledger 是空的有兩種情況：新資料庫的 schema 已經是最新的；ledger 出現之前
    （0.0.x）的資料庫則缺少 v17 加的 api_tokens.scope 欄位。
    """
    if applied:
        too_old = max(applied) < OLDEST_UPGRADABLE
    else:
        too_old = not await column_exists(db, "api_tokens", "scope")
    if too_old:
        raise DatabaseTooOld(
            "This database was written by a JustWiki version older than 0.1.11, which "
            "this version can no longer upgrade. Nothing was changed. Start it once with "
            "JustWiki 1.4.0 to bring it up to date, then start this version."
        )


async def pending_migrations(db: aiosqlite.Connection) -> list[int]:
    """Versions `run_migrations` would apply to an existing database, read
    without writing anything. A database with no pages table is a new install:
    init_db creates the current schema, so there is nothing to upgrade."""
    if not await table_exists(db, "pages"):
        return []
    applied: set[int] = set()
    if await table_exists(db, "schema_migrations"):
        applied = await _applied_versions(db)
    await _require_upgradable(db, applied)
    return [version for version, _, _ in MIGRATIONS if version not in applied]


async def run_migrations(db: aiosqlite.Connection) -> list[int]:
    """Apply any pending migrations. Returns the versions applied this run.

    Also ensures schema-invariant indexes (see `_INDEX_INVARIANTS`) regardless
    of whether any migration ran, so fresh DBs get them too.
    """
    await _ensure_ledger(db)

    applied = await _applied_versions(db)
    await _require_upgradable(db, applied)

    just_applied: list[int] = []
    for version, name, fn in MIGRATIONS:
        if version in applied:
            continue
        logger.info("Applying schema migration %03d: %s", version, name)
        try:
            await fn(db)
            await db.execute(
                "INSERT INTO schema_migrations (version, name) VALUES (?, ?)",
                (version, name),
            )
            await db.commit()
        except Exception:
            # Leave the half-applied state on disk so an operator can inspect
            # it. The next startup will retry from this same migration.
            logger.exception("Schema migration %03d (%s) failed", version, name)
            raise
        just_applied.append(version)

    await _ensure_indexes(db)
    return just_applied
