import uuid

import aiosqlite

from app.migrations.schema import column_exists, table_exists


async def migrate(db: aiosqlite.Connection) -> None:
    """同步目標，以及每個 diagram 跨站穩定的 sync_key。

    頁面用 ::drawio[整數 id] 引用 diagram，同一個 id 在別站是另一張圖，所以匯出時
    改寫成 sync_key。既有的 diagram 在這裡補上隨機值，新的在建立時產生。
    """
    await db.execute(
        """CREATE TABLE IF NOT EXISTS sync_targets (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            name           TEXT    NOT NULL,
            remote         TEXT    NOT NULL,
            branch         TEXT    NOT NULL DEFAULT 'main',
            token          TEXT,
            scope_kind     TEXT    NOT NULL CHECK (scope_kind IN ('subtree', 'public')),
            scope_slug     TEXT,
            interval_hours INTEGER NOT NULL DEFAULT 24,
            enabled        INTEGER NOT NULL DEFAULT 0,
            created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (remote, branch)
        )"""
    )
    # diagrams 表已經移除（m028），從更舊的版本升級時 SCHEMA_SQL 不會再建立它
    if await table_exists(db, "diagrams"):
        if not await column_exists(db, "diagrams", "sync_key"):
            await db.execute("ALTER TABLE diagrams ADD COLUMN sync_key TEXT")
        rows = await db.execute_fetchall("SELECT id FROM diagrams WHERE sync_key IS NULL")
        for row in rows:
            await db.execute(
                "UPDATE diagrams SET sync_key = ? WHERE id = ?", (uuid.uuid4().hex, row["id"])
            )
