
import aiosqlite


# 1.3 以前的預設範本名稱和說明是英文；只改還是原預設值的，使用者改過的保留
_TEMPLATE_RENAMES = (
    (("Troubleshooting", "問題排除指南模板"), ("問題排除", "問題排除指南模板")),
    (("ADR", "Architecture Decision Record"), ("ADR", "架構決策紀錄")),
)


async def migrate(db: aiosqlite.Connection) -> None:
    for (old_name, old_description), (new_name, new_description) in _TEMPLATE_RENAMES:
        if old_name != new_name and await db.execute_fetchall(
            "SELECT 1 FROM templates WHERE name = ?", (new_name,)
        ):
            continue
        await db.execute(
            "UPDATE templates SET name = ?, description = ? WHERE name = ? AND description = ?",
            (new_name, new_description, old_name, old_description),
        )
    await db.commit()
