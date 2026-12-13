
import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """Add the per-user email digest preference and its progress markers.

    `digest_after_id` is the newest notification id already covered by a
    digest (or present when the user subscribed); `digest_sent_at` is when
    the last digest period was handled. Everyone starts unsubscribed.
    """
    columns = (
        ("digest_frequency", "TEXT NOT NULL DEFAULT 'off' "
         "CHECK (digest_frequency IN ('off', 'daily', 'weekly'))"),
        ("digest_language", "TEXT NOT NULL DEFAULT 'en'"),
        ("digest_after_id", "INTEGER NOT NULL DEFAULT 0"),
        ("digest_sent_at", "TIMESTAMP"),
    )
    for name, ddl in columns:
        if not await column_exists(db, "users", name):
            await db.execute(f"ALTER TABLE users ADD COLUMN {name} {ddl}")
