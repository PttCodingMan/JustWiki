"""把主程序挑好的公開頁面寫進暫存資料庫，快照才會只有這些頁面。"""
import json
import shutil
from pathlib import Path

from app.config import settings
from app.services.page_tags import set_page_tags
from app.services.search import rebuild_search_index
from app.services.wikilink import parse_and_update_backlinks
from app.welcome import WELCOME_PAGES_KEY


def _depth(page: dict, by_slug: dict[str, dict]) -> int:
    depth = 0
    while page["parent"] is not None:
        page = by_slug[page["parent"]]
        depth += 1
    return depth


async def insert_bundle(db, bundle: dict, admin_id: int) -> None:
    """Insert the bundle's pages, tags and site settings, and copy its media. Does not commit."""
    by_slug = {p["slug"]: p for p in bundle["pages"]}
    ids: dict[str, int] = {}
    # 父頁先寫，子頁才拿得到 parent_id
    for page in sorted(bundle["pages"], key=lambda p: (_depth(p, by_slug), p["slug"])):
        cursor = await db.execute(
            # 這裡的頁面都是公開的；標成公開，部落格的 feed 才找得到它們
            """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by, created_at, updated_at,
                                is_public, is_blog, published_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (page["slug"], page["title"], page["content_md"], ids.get(page["parent"]),
             page["sort_order"], admin_id, page["created_at"], page["updated_at"],
             1 if page["is_blog"] else 0, page["published_at"]),
        )
        page_id = ids[page["slug"]] = cursor.lastrowid
        # 版本時間用頁面的更新時間：內容沒變時兩次輸出要一模一樣，同步目標才不會多一個 commit
        await db.execute(
            """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num, edited_at)
               VALUES (?, ?, ?, ?, 1, ?)""",
            (page_id, page["title"], page["content_md"], admin_id, page["updated_at"]),
        )
        await rebuild_search_index(db, page_id, page["title"], page["content_md"])
        await set_page_tags(db, page_id, page["tags"])
        for old_path in page["aliases"]:
            await db.execute("INSERT INTO page_redirects (old_path, page_id) VALUES (?, ?)", (old_path, page_id))
    for page in bundle["pages"]:
        await parse_and_update_backlinks(db, ids[page["slug"]], page["content_md"])

    site = dict(bundle["settings"])
    if site.get("home_page_slug") not in ids:
        site.pop("home_page_slug", None)
    site[WELCOME_PAGES_KEY] = json.dumps(bundle["welcome_page_slugs"], sort_keys=True)
    for key, value in site.items():
        await db.execute("INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)", (key, value))

    media_dir = Path(settings.MEDIA_DIR)
    media_dir.mkdir(parents=True, exist_ok=True)
    source = Path(bundle["media_dir"])
    for name in bundle["media"]:
        if (source / name).is_file():
            shutil.copyfile(source / name, media_dir / name)


async def pin_first_root_as_home(db) -> None:
    """Without a published home page, `/` opens the first top-level page of the tree."""
    pinned = await db.execute_fetchall(
        "SELECT 1 FROM site_settings s JOIN pages p ON p.slug = s.value "
        "WHERE s.key = 'home_page_slug' AND p.deleted_at IS NULL"
    )
    if pinned:
        return
    first = await db.execute_fetchall(
        "SELECT slug FROM pages WHERE parent_id IS NULL AND deleted_at IS NULL ORDER BY sort_order, title LIMIT 1"
    )
    if first:
        await db.execute(
            "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('home_page_slug', ?)", (first[0]["slug"],)
        )
