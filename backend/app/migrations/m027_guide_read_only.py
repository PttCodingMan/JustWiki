
import aiosqlite


async def migrate(db: aiosqlite.Connection) -> None:
    """已由 030 取代：內建導覽不再唯讀，也不再隨程式更新，這裡什麼都不做。

    保留編號是因為已升級的資料庫在 schema_migrations 記著它。
    """
