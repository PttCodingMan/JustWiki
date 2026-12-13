
import aiosqlite

from app.migrations.schema import column_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """Add `deleted_with_id`: the page whose deletion took this one to the trash.

    Deleting a page trashes its whole subtree; the descendants point at that
    page so the trash can list, restore and purge the tree as one item.
    Pages trashed before this keep NULL and stay separate items.
    """
    if not await column_exists(db, "pages", "deleted_with_id"):
        await db.execute("ALTER TABLE pages ADD COLUMN deleted_with_id INTEGER")
