
import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """Replace `users.sessions_revoked_at` with a `session_gen` counter.

    The timestamp had one-second resolution, so a session minted in the same
    second as the revocation survived it. Session JWTs now carry the
    generation they were minted under and a revocation bumps it. Users who
    had been revoked start at 1, so the tokens they held before (which carry
    no generation, read as 0) stay dead.
    """
    if not await column_exists(db, "users", "session_gen"):
        await db.execute("ALTER TABLE users ADD COLUMN session_gen INTEGER NOT NULL DEFAULT 0")
    if await column_exists(db, "users", "sessions_revoked_at"):
        await db.execute("UPDATE users SET session_gen = 1 WHERE sessions_revoked_at IS NOT NULL")
        await db.execute("ALTER TABLE users DROP COLUMN sessions_revoked_at")
