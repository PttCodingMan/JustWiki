
import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """Threads for comments: replies, an optional quote anchor, resolving.

    A reply points at its thread's first comment (`parent_id`, one level).
    An inline comment stores the quoted text with a little context on each
    side so it can be found again after the page changes. Existing
    comments stay page-level, unresolved threads of their own.
    """
    columns = (
        ("parent_id", "INTEGER REFERENCES comments(id) ON DELETE CASCADE"),
        ("anchor_quote", "TEXT"),
        ("anchor_prefix", "TEXT"),
        ("anchor_suffix", "TEXT"),
        ("resolved_at", "TIMESTAMP"),
        ("resolved_by", "INTEGER REFERENCES users(id) ON DELETE SET NULL"),
    )
    for name, ddl in columns:
        if not await column_exists(db, "comments", name):
            await db.execute(f"ALTER TABLE comments ADD COLUMN {name} {ddl}")
