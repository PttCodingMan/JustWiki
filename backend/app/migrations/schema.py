"""Schema probes shared by the migrations and the runner."""
import aiosqlite


async def column_exists(db: aiosqlite.Connection, table: str, col: str) -> bool:
    # PRAGMA doesn't accept bind params for the table name, so quote the
    # identifier defensively. Today every caller passes a hard-coded literal,
    # but quoting blocks injection if a future caller ever feeds user input.
    safe = table.replace('"', '""')
    rows = await db.execute_fetchall(f'PRAGMA table_info("{safe}")')
    return any(r["name"] == col for r in rows)


async def table_exists(db: aiosqlite.Connection, table: str) -> bool:
    rows = await db.execute_fetchall(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
    )
    return bool(rows)
