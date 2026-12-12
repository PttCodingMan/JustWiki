"""新 wiki 一開始就有的頁面：每種介面語言一封信，是可以直接編輯的一般頁面。

首次啟動時由 database.seed_welcome_page 種下，之後不會再被改寫。使用說明只放在
靜態 demo（backend/demo/），demo 的導覽樹用 insert_welcome_pages 種信，再把說明頁掛在信底下。
"""
import json
import logging
import shutil
from pathlib import Path
from typing import Callable

from app.config import settings
from app.services.media_ref import parse_and_update_media_refs
from app.services.search import rebuild_search_index
from app.services.wikilink import parse_and_update_backlinks

logger = logging.getLogger(__name__)

WELCOME_DIR = Path(__file__).parent / "seed" / "welcome"
WELCOME_MEDIA_DIR = WELCOME_DIR / "media"

# 必須和 frontend/src/locales 的語言一致；每種語言的信是同層的根頁面，依這個順序排列
WELCOME_LANGUAGES = ("en", "zh-TW", "ja", "ko")

# site_settings 的 key：{語言: 該語言那封信的 slug}
WELCOME_PAGES_KEY = "welcome_page_slugs"


def read_welcome_page(lang: str) -> tuple[str, str]:
    """(title, content) of a language's letter; the file's leading `# ` line is the title."""
    text = (WELCOME_DIR / f"{lang}.md").read_text(encoding="utf-8")
    first, _, rest = text.partition("\n")
    if not first.startswith("# "):
        raise ValueError(f"{lang}.md must start with a '# ' title")
    return first[2:].strip(), rest.strip() + "\n"


async def _insert_welcome_media(db, admin_id) -> None:
    """Copy the photos the letters show into the media dir and add them to the media library.

    Like the logo this is best effort: a photo that cannot be copied is left
    out, so a read-only media volume does not stop the first launch.
    """
    media_dir = Path(settings.MEDIA_DIR).resolve()
    for src in sorted(WELCOME_MEDIA_DIR.glob("*.jpg")):
        dst = media_dir / src.name
        try:
            media_dir.mkdir(parents=True, exist_ok=True)
            if not dst.exists():
                shutil.copy2(src, dst)
        except OSError:
            logger.warning("Seeding welcome photo %s failed", src.name, exc_info=True)
            continue
        # 回收桶清空後會重新種信，那時照片的 media 列可能還在
        registered = await db.execute_fetchall(
            "SELECT 1 FROM media WHERE filename = ?", (src.name,)
        )
        if registered:
            continue
        await db.execute(
            """INSERT INTO media (filename, original_name, filepath, mime_type, size_bytes, uploaded_by)
               VALUES (?, ?, ?, 'image/jpeg', ?, ?)""",
            (src.name, src.name, str(dst), dst.stat().st_size, admin_id),
        )


async def insert_welcome_pages(
    db, admin_id, slug_for: Callable[[str], str], sort_order: int = 0
) -> dict[str, str]:
    """Insert every language's letter as a root page from `sort_order` on.

    `slug_for(lang)` gives each page its slug. Records and returns {language: slug}.
    Does not commit.
    """
    await _insert_welcome_media(db, admin_id)
    slugs: dict[str, str] = {}
    written: list[tuple[int, str]] = []
    for index, lang in enumerate(WELCOME_LANGUAGES):
        title, content = read_welcome_page(lang)
        slug = slug_for(lang)
        cursor = await db.execute(
            """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by)
               VALUES (?, ?, ?, NULL, ?, ?)""",
            (slug, title, content, sort_order + index, admin_id),
        )
        await db.execute(
            """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
               VALUES (?, ?, ?, ?, 1)""",
            (cursor.lastrowid, title, content, admin_id),
        )
        await rebuild_search_index(db, cursor.lastrowid, title, content)
        written.append((cursor.lastrowid, content))
        slugs[lang] = slug

    # 全部寫完才解析：連到後面才寫入的頁面也找得到
    for page_id, content in written:
        await parse_and_update_backlinks(db, page_id, content)
        await parse_and_update_media_refs(db, page_id, content)
    await db.execute(
        "INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)",
        (WELCOME_PAGES_KEY, json.dumps(slugs, ensure_ascii=False)),
    )
    return slugs


async def read_welcome_slugs(db) -> dict[str, str]:
    """{language: slug} for the letters still in the wiki (not deleted)."""
    rows = await db.execute_fetchall(
        "SELECT value FROM site_settings WHERE key = ?", (WELCOME_PAGES_KEY,)
    )
    if not rows:
        return {}
    try:
        slugs = json.loads(rows[0]["value"])
    except ValueError:
        return {}
    if not isinstance(slugs, dict):
        return {}
    wanted = [s for s in slugs.values() if isinstance(s, str)]
    if not wanted:
        return {}
    placeholders = ",".join("?" * len(wanted))
    live = {
        r["slug"] for r in await db.execute_fetchall(
            f"SELECT slug FROM pages WHERE deleted_at IS NULL AND slug IN ({placeholders})",
            wanted,
        )
    }
    return {lang: slug for lang, slug in slugs.items() if slug in live}
