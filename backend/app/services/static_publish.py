"""把公開頁面發布成靜態網站。

挑出要公開的頁面（和同步目標的「所有公開頁面」同一套規則），連到沒公開頁面的連結改成
一般文字，再交給 `python -m app.static_site` 在自己的程序裡建置：那個程序對一個只有
這些頁面的暫存資料庫啟動 JustWiki，以匿名訪客的身分存下每個讀取 API 的回應，所以留言、
版本歷史、帳號這些東西根本不在它的資料庫裡。
"""
import asyncio
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from app.config import settings
from app.database import get_db
from app.services import sync_export
from app.services.site_settings import read_all
from app.static_site.links import unlink_missing_pages
from app.welcome import read_welcome_slugs

BACKEND_DIR = Path(__file__).resolve().parents[2]
# 輸出的錯誤訊息只留最後幾行，夠看出原因又不會塞滿同步目標的狀態
ERROR_TAIL_LINES = 5
# 建置卡住時不能一直佔著同步目標的鎖；上千頁在 1 vCPU 上也只要幾十秒
BUILD_TIMEOUT_SECONDS = 600


class PublishError(Exception):
    pass


def validate_site_url(raw: str) -> str:
    url = raw.strip()
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.query or parts.fragment:
        raise PublishError("site_url_invalid")
    return url


async def collect_bundle(db) -> dict:
    """The public pages, their tags, the media they use and the settings the site shows."""
    selection = await sync_export.select_pages(db, "public", None)
    ids = json.dumps([p["id"] for p in selection.exported])
    rows = [dict(r) for r in await db.execute_fetchall(
        "SELECT id, slug, title, content_md, parent_id, sort_order, created_at, updated_at, is_blog, published_at "
        "FROM pages "
        "WHERE id IN (SELECT value FROM json_each(?))",
        (ids,),
    )]
    slug_of = {r["id"]: r["slug"] for r in rows}
    tags: dict[int, list[str]] = {}
    for t in await db.execute_fetchall(
        "SELECT pt.page_id, t.name FROM page_tags pt JOIN tags t ON t.id = pt.tag_id "
        "WHERE pt.page_id IN (SELECT value FROM json_each(?))",
        (ids,),
    ):
        tags.setdefault(t["page_id"], []).append(t["name"])
    media = await db.execute_fetchall(
        "SELECT DISTINCT m.filename FROM media_references r JOIN media m ON m.id = r.media_id "
        "WHERE r.page_id IN (SELECT value FROM json_each(?))",
        (ids,),
    )
    aliases: dict[int, list[str]] = {}
    for row in await db.execute_fetchall(
        "SELECT page_id, old_path FROM page_redirects WHERE page_id IN (SELECT value FROM json_each(?)) "
        "ORDER BY old_path",
        (ids,),
    ):
        aliases.setdefault(row["page_id"], []).append(row["old_path"])
    site = await read_all()
    published = set(slug_of.values())
    return {
        "pages": [
            {
                "slug": r["slug"],
                "title": r["title"],
                "content_md": unlink_missing_pages(r["content_md"], published),
                # 父頁沒公開時，它在靜態網站上是頂層頁
                "parent": slug_of.get(r["parent_id"]),
                "sort_order": r["sort_order"],
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
                "tags": sorted(tags.get(r["id"], [])),
                "is_blog": bool(r["is_blog"]),
                "published_at": r["published_at"],
                "aliases": aliases.get(r["id"], []),
            }
            for r in sorted(rows, key=lambda r: r["slug"])
        ],
        "settings": {
            "site_name": site["site_name"],
            "footer_text": site["footer_text"],
            "home_page_slug": site["home_page_slug"],
        },
        "welcome_page_slugs": {
            lang: slug for lang, slug in (await read_welcome_slugs(db)).items() if slug in published
        },
        "media": sorted(m["filename"] for m in media),
        "media_dir": str(Path(settings.MEDIA_DIR).resolve()),
    }


def _run_builder(bundle_path: Path, dist_dir: Path, out_dir: Path, site_url: str) -> None:
    try:
        result = subprocess.run(
            [sys.executable, "-m", "app.static_site", str(bundle_path), str(dist_dir), str(out_dir), site_url],
            cwd=BACKEND_DIR,
            capture_output=True,
            text=True,
            timeout=BUILD_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired as exc:
        raise PublishError(f"building the static site took over {BUILD_TIMEOUT_SECONDS} seconds") from exc
    if result.returncode != 0:
        tail = "\n".join(result.stderr.strip().splitlines()[-ERROR_TAIL_LINES:])
        raise PublishError(f"building the static site failed: {tail}")


async def build_site(out_dir: Path, site_url: str, dist_dir: Path | None = None) -> None:
    """Write the static site of the public pages into `out_dir`, which must not exist yet."""
    site_url = validate_site_url(site_url)
    dist_dir = Path(dist_dir or settings.FRONTEND_DIST_DIR)
    if not (dist_dir / "index.html").is_file():
        raise PublishError(f"no frontend build at {dist_dir}")
    bundle = await collect_bundle(await get_db())
    if not bundle["pages"]:
        raise PublishError("no public pages to publish")
    with tempfile.TemporaryDirectory(prefix="justwiki-static-bundle-") as tmp:
        bundle_path = Path(tmp) / "bundle.json"
        bundle_path.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
        await asyncio.to_thread(_run_builder, bundle_path, dist_dir, out_dir, site_url)
