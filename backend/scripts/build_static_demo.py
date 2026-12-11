"""Snapshot the built-in guide into static files for the read-only demo.

Run from ``backend/`` after building the frontend with ``VITE_DEMO=true``:

    PYTHONPATH=. python scripts/build_static_demo.py ../frontend/dist

The script boots JustWiki against a throwaway data directory with
ANONYMOUS_READ on, inserts the same guide a new wiki starts with
(``app/guide.py``, one tree per UI language), then calls every read endpoint
the guest UI uses (in-process, no server) and writes each response to
``<out>/demo-api/<path>.json`` as ``{"status": ..., "data": ...}``.
``frontend/src/lib/demoApi.js`` serves those files in place of the backend.
Media files are copied to ``<out>/api/media/``, and ``_search.json`` holds the
page text for the client-side search.

Each guide page's slug is derived from its language and name, so page URLs
stay the same from one build to the next even as pages are added.

demo 的讀者是還在評估的人，跟新安裝的 wiki 不同：每種語言的導覽頁最前面會接上
``app/seed/demo/<lang>.md`` 的 demo 開場（比較表、截圖、賣點），開場用到的截圖從
``docs/images/`` 複製過去，``/settings`` 快照另外帶 ``demo_home_slugs``（語言 → 導覽頁
slug），讓 demo 的首頁打開導覽頁。新安裝的 wiki 不會讀這些檔案。
"""
import asyncio
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

BACKEND_DIR = Path(__file__).resolve().parents[1]
DEMO_INTRO_DIR = BACKEND_DIR / "app" / "seed" / "demo"
DOCS_IMAGES_DIR = BACKEND_DIR.parent / "docs" / "images"
DEMO_HOME_PAGE = "tour"


def _configure_env(tmp: Path) -> None:
    # Must run before anything imports app.config (pydantic-settings reads
    # the environment once, at import time).
    os.environ.update({
        "DATA_DIR": str(tmp),
        "DB_PATH": str(tmp / "just-wiki.db"),
        "MEDIA_DIR": str(tmp / "media"),
        "ANONYMOUS_READ": "true",
        "CHECK_UPDATES": "false",
        # Throwaway values: the database never leaves this temp directory.
        "SECRET_KEY": os.urandom(32).hex(),
        "ADMIN_PASS": os.urandom(16).hex(),
    })


def _guide_slug(lang: str, name: str) -> str:
    """A slug in the app's own format, fixed for a given guide page."""
    from app.services.page_slug import PAGE_SLUG_ALPHABET, PAGE_SLUG_LENGTH

    digest = hashlib.sha256(f"justwiki-demo:{lang}:{name}".encode()).digest()
    return "".join(PAGE_SLUG_ALPHABET[b % len(PAGE_SLUG_ALPHABET)] for b in digest[:PAGE_SLUG_LENGTH])


async def _seed_guide(db) -> None:
    from app.guide import GUIDE_LANGUAGES, GUIDE_PAGES, insert_guide

    slugs = [_guide_slug(lang, name) for lang in GUIDE_LANGUAGES for name, _ in GUIDE_PAGES]
    if len(set(slugs)) != len(slugs):
        sys.exit("Two guide pages hash to the same slug; rename one of them")
    admin_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    ))[0]["id"]
    await insert_guide(db, admin_id, _guide_slug)
    await db.commit()


async def _add_demo_intros(db) -> dict[str, str]:
    """Put each language's demo intro at the top of its tour page; returns {language: tour slug}."""
    from app.config import settings
    from app.guide import GUIDE_LANGUAGES, GUIDE_PAGES
    from app.services.media_ref import extract_media_filenames
    from app.services.page_slug import rewrite_page_slugs
    from app.services.search import rebuild_search_index
    from app.services.wikilink import parse_and_update_backlinks

    media_dir = Path(settings.MEDIA_DIR)
    media_dir.mkdir(parents=True, exist_ok=True)
    homes: dict[str, str] = {}
    for lang in GUIDE_LANGUAGES:
        slugs = {name: _guide_slug(lang, name) for name, _ in GUIDE_PAGES}
        intro = rewrite_page_slugs((DEMO_INTRO_DIR / f"{lang}.md").read_text(encoding="utf-8"), slugs)
        for name in extract_media_filenames(intro):
            shutil.copyfile(DOCS_IMAGES_DIR / name, media_dir / name)

        slug = slugs[DEMO_HOME_PAGE]
        page = (await db.execute_fetchall(
            "SELECT id, title, content_md FROM pages WHERE slug = ?", (slug,)
        ))[0]
        content = intro.rstrip("\n") + "\n\n" + page["content_md"]
        await db.execute("UPDATE pages SET content_md = ? WHERE id = ?", (content, page["id"]))
        # 只有一個版本，跟著改才不會讓歷史裡的內容和頁面對不上
        await db.execute("UPDATE page_versions SET content_md = ? WHERE page_id = ?", (content, page["id"]))
        await rebuild_search_index(db, page["id"], page["title"], content)
        await parse_and_update_backlinks(db, page["id"], content)
        homes[lang] = slug
    await db.commit()
    return homes


# Endpoints the guest UI calls that don't depend on a page. Query params are
# ignored by the demo client, so each is captured once with the widest page.
GLOBAL_ENDPOINTS = [
    "/auth/me",
    "/settings",
    "/pages/tree",
    "/pages/graph",
    "/auth/providers",
    "/pages?page=1&per_page=100",
    "/tags",
    "/activity?page=1&per_page=100",
    "/activity/stats",
    "/bookmarks",
    "/notifications",
    "/groups",
    "/reviews?scope=all",
    "/dashboard/stats",
    "/trash",
    "/templates",
    "/media",
]

PAGE_ENDPOINTS = [
    "",
    "/tags",
    "/backlinks",
    "/children",
    "/comments",
    "/versions",
    "/my-permission",
    "/watch",
    "/acl",
]


def _out_path(root: Path, endpoint: str) -> Path:
    path = endpoint.split("?", 1)[0].strip("/")
    # Each segment is percent-encoded so a slug or tag can't escape the
    # output directory; demoApi.js encodes the same way.
    parts = [quote(p, safe="") for p in path.split("/")]
    return root.joinpath(*parts[:-1], parts[-1] + ".json")


async def _snapshot(out_dir: Path) -> None:
    from httpx import ASGITransport, AsyncClient

    from app.auth import ensure_admin_exists
    from app.config import settings
    from app.database import boot_db_context, close_db, init_db, seed_welcome_page
    from app.main import app

    async with boot_db_context() as db:
        await init_db()
        await ensure_admin_exists()
        await _seed_guide(db)
        demo_homes = await _add_demo_intros(db)
        # Pages now exist, so this only copies the logo into media/ and
        # skips the first-launch guide.
        await seed_welcome_page(db)
        pages = [dict(r) for r in await db.execute_fetchall(
            """SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count,
                      COALESCE((SELECT json_group_array(t.name) FROM page_tags pt
                                JOIN tags t ON t.id = pt.tag_id WHERE pt.page_id = p.id), '[]') AS tags
               FROM pages p WHERE p.deleted_at IS NULL ORDER BY p.title"""
        )]
    await close_db()

    api_root = out_dir / "demo-api"
    if api_root.exists():
        shutil.rmtree(api_root)

    endpoints = list(GLOBAL_ENDPOINTS)
    for p in pages:
        endpoints += [f"/pages/{p['slug']}{suffix}" for suffix in PAGE_ENDPOINTS]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://demo") as client:
        for ep in endpoints:
            res = await client.get("/api" + ep)
            try:
                data = res.json()
            except ValueError:
                data = None
            if ep == "/settings":
                data = {**res.json(), "demo_home_slugs": demo_homes}
            target = _out_path(api_root, ep)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(
                json.dumps({"status": res.status_code, "data": data}, ensure_ascii=False),
                encoding="utf-8",
            )
    await close_db()

    for p in pages:
        p["tags"] = json.loads(p["tags"])
    (api_root / "_search.json").write_text(json.dumps(pages, ensure_ascii=False), encoding="utf-8")

    media_out = out_dir / "api" / "media"
    if media_out.exists():
        shutil.rmtree(media_out)
    shutil.copytree(settings.MEDIA_DIR, media_out)

    print(f"Wrote {len(endpoints)} responses and {len(pages)} pages to {api_root}")


def main() -> None:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "../frontend/dist").resolve()
    if not (out_dir / "index.html").is_file():
        sys.exit(f"{out_dir} has no index.html; build the frontend with VITE_DEMO=true first")

    tmp = Path(tempfile.mkdtemp(prefix="justwiki-demo-"))
    try:
        _configure_env(tmp)
        asyncio.run(_snapshot(out_dir))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # GitHub Pages serves 404.html for unknown paths; making it the SPA shell
    # lets deep links like /page/<slug> load the app instead of a 404.
    shutil.copyfile(out_dir / "index.html", out_dir / "404.html")


if __name__ == "__main__":
    main()
