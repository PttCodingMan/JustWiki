
import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """Add `root_page_id` to api_tokens; existing tokens stay unrestricted (NULL)."""
    if not await column_exists(db, "api_tokens", "root_page_id"):
        await db.execute("ALTER TABLE api_tokens ADD COLUMN root_page_id INTEGER")
