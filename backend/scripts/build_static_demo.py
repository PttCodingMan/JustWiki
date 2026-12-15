"""Build the read-only demo site from the demo guide.

Run from ``backend/`` after building the frontend:

    PYTHONPATH=. python scripts/build_static_demo.py ../frontend/dist <out> <site url>

The script boots JustWiki against a throwaway data directory, inserts the demo
guide (``demo/guide.py``, one tree per UI language rooted at that language's
tour) and writes the site with ``app.static_site.snapshot``, the same writer
that publishes a wiki's public pages: the frontend build, every read endpoint
the guest UI calls, and an HTML entry per page.

Each guide page's slug is derived from its language and name, so page URLs
stay the same from one build to the next even as pages are added.

使用說明只存在於 demo：新安裝的 wiki 只有 ``app/seed/welcome/<lang>.md`` 那封信，demo 不種
那封信；``backend/demo/guide/<lang>/`` 的使用說明以導覽頁為每種語言的根頁
（``demo/guide.py``，與新 wiki 無關）。導覽頁自己帶著給評估者的開場（比較表、截圖、賣點），
它用到的截圖從 ``docs/images/`` 複製進 media。導覽頁記在 ``welcome_page_slugs``，和安裝好的
wiki 裡的信一樣：首頁打開訪客語言的導覽頁，側欄也只展開那一棵樹。設定快照另外帶
``demo: true``，頁首的登入位置改放 GitHub 連結。
"""
import asyncio
import hashlib
import json
import shutil
import sys
import tempfile
from pathlib import Path

from app.static_site.env import configure_env

BACKEND_DIR = Path(__file__).resolve().parents[1]
DOCS_IMAGES_DIR = BACKEND_DIR.parent / "docs" / "images"
DEMO_HOME_PAGE = "tour"


def _guide_slug(lang: str, name: str) -> str:
    """A slug in the app's own format, fixed for a given guide page."""
    from app.services.page_slug import PAGE_SLUG_ALPHABET, PAGE_SLUG_LENGTH

    digest = hashlib.sha256(f"justwiki-demo:{lang}:{name}".encode()).digest()
    return "".join(PAGE_SLUG_ALPHABET[b % len(PAGE_SLUG_ALPHABET)] for b in digest[:PAGE_SLUG_LENGTH])


async def _seed_guide(db) -> dict[str, str]:
    """Insert the demo guide and copy the screenshots it shows; returns {language: tour slug}."""
    from app.config import settings
    from app.services.media_ref import extract_media_filenames
    from demo.guide import GUIDE_LANGUAGES, GUIDE_PAGES, insert_demo_guide, read_guide_page

    slugs = [_guide_slug(lang, name) for lang in GUIDE_LANGUAGES for name, _ in GUIDE_PAGES]
    if len(set(slugs)) != len(slugs):
        sys.exit("Two guide pages hash to the same slug; rename one of them")
    admin_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    ))[0]["id"]
    await insert_demo_guide(db, admin_id, _guide_slug)
    await db.commit()

    # 頁面用到的 docs/images 截圖；logo 由種子流程自己放進 media
    media_dir = Path(settings.MEDIA_DIR)
    media_dir.mkdir(parents=True, exist_ok=True)
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            for filename in extract_media_filenames(read_guide_page(lang, name)[1]):
                if (DOCS_IMAGES_DIR / filename).is_file():
                    shutil.copyfile(DOCS_IMAGES_DIR / filename, media_dir / filename)
    return {lang: _guide_slug(lang, DEMO_HOME_PAGE) for lang in GUIDE_LANGUAGES}


async def _build(dist_dir: Path, out_dir: Path, site_url: str) -> None:
    from app.auth import ensure_admin_exists
    from app.database import boot_db_context, close_db, init_db, seed_welcome_page
    from app.static_site import snapshot
    from app.welcome import WELCOME_PAGES_KEY

    try:
        async with boot_db_context() as db:
            await init_db()
            await ensure_admin_exists()
            demo_homes = await _seed_guide(db)
            # Pages now exist, so this only copies the logo into media/ and
            # skips the first-launch letter: the letter belongs to installed wikis.
            await seed_welcome_page(db)
            await db.execute(
                "INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)",
                (WELCOME_PAGES_KEY, json.dumps(demo_homes)),
            )
            await db.commit()
    finally:
        await close_db()
    await snapshot.write_site(out_dir, dist_dir, site_url, {"demo": True})
    print(f"Wrote the demo site to {out_dir}")


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit("usage: build_static_demo.py <frontend dist> <out> <site url>")
    dist_dir, out_dir, site_url = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), sys.argv[3]
    if not (dist_dir / "index.html").is_file():
        sys.exit(f"{dist_dir} has no index.html; build the frontend first")

    tmp = Path(tempfile.mkdtemp(prefix="justwiki-demo-"))
    try:
        configure_env(tmp)
        asyncio.run(_build(dist_dir, out_dir, site_url))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
