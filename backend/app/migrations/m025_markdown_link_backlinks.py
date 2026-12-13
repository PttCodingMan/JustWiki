
import aiosqlite


async def migrate(db: aiosqlite.Connection) -> None:
    """重新解析每一頁的連結，把站內 Markdown 連結補進 backlinks。

    backlinks 以前只認 [[wikilink]]，[文字](/page/slug) 要等該頁下次存檔才會補上。
    已刪除的頁面還原時會重新解析，這裡不用處理。
    """
    from app.services.wikilink import parse_and_update_backlinks

    pages = await db.execute_fetchall("SELECT id, content_md FROM pages WHERE deleted_at IS NULL")
    for page in pages:
        await parse_and_update_backlinks(db, page["id"], page["content_md"])
