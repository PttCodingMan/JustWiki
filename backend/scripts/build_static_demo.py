"""Snapshot the built-in guide into static files for the read-only demo.

Run from ``backend/`` after building the frontend with ``VITE_DEMO=true``:

    DEMO_SITE_URL=https://justwiki.cc PYTHONPATH=. python scripts/build_static_demo.py ../frontend/dist

The script boots JustWiki against a throwaway data directory with
ANONYMOUS_READ on, inserts the same guide a new wiki starts with
(``app/guide.py``, one tree per UI language), then calls every read endpoint
the guest UI uses (in-process, no server) and writes each response to
``<out>/demo-api/<path>.json`` as ``{"status": ..., "data": ...}``.
``frontend/src/lib/demoApi.js`` serves those files in place of the backend.
Media files are copied to ``<out>/api/media/``, and ``_search.json`` holds the
page text for the client-side search.

Every page also gets ``<out>/page/<slug>.html``: the app shell with that
page's title, description and canonical URL, so GitHub Pages answers a deep
link with 200 instead of its 404 fallback. ``sitemap.xml`` and ``robots.txt``
list those URLs under ``DEMO_SITE_URL``, the site's public address.

Each guide page's slug is derived from its language and name, so page URLs
stay the same from one build to the next even as pages are added.
"""
import asyncio
import hashlib
import html
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote
from xml.sax.saxutils import escape as xml_escape

from app.services.markdown_text import markdown_to_plain

SHELL_TITLE = "<title>JustWiki</title>"
SITE_TITLE = "JustWiki: a lightweight, self-hosted wiki for small teams"
SITE_DESCRIPTION = (
    "A lightweight, self-hosted wiki for small teams. Markdown-first, and all your data "
    "is one SQLite file plus a media folder — no external database."
)
# 搜尋結果摘要大約顯示這個長度，再長會被截掉
DESCRIPTION_MAX_LEN = 160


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
    "/diagrams",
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


async def _snapshot(out_dir: Path) -> list[dict]:
    from httpx import ASGITransport, AsyncClient

    from app.auth import ensure_admin_exists
    from app.config import settings
    from app.database import boot_db_context, close_db, init_db, seed_welcome_page
    from app.main import app

    async with boot_db_context() as db:
        await init_db()
        await ensure_admin_exists()
        await _seed_guide(db)
        # Pages now exist, so this only copies the logo into media/ and
        # skips the first-launch guide.
        await seed_welcome_page(db)
        pages = [dict(r) for r in await db.execute_fetchall(
            """SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count,
                      COALESCE((SELECT json_group_array(t.name) FROM page_tags pt
                                JOIN tags t ON t.id = pt.tag_id WHERE pt.page_id = p.id), '[]') AS tags
               FROM pages p WHERE p.deleted_at IS NULL ORDER BY p.title"""
        )]
        diagram_ids = [r["id"] for r in await db.execute_fetchall("SELECT id FROM diagrams")]
    await close_db()

    api_root = out_dir / "demo-api"
    if api_root.exists():
        shutil.rmtree(api_root)

    endpoints = list(GLOBAL_ENDPOINTS)
    for p in pages:
        endpoints += [f"/pages/{p['slug']}{suffix}" for suffix in PAGE_ENDPOINTS]
    endpoints += [f"/diagrams/{i}" for i in diagram_ids]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://demo") as client:
        for ep in endpoints:
            res = await client.get("/api" + ep)
            try:
                data = res.json()
            except ValueError:
                data = None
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
    return pages


def _site_root(site_url: str) -> str:
    if not site_url:
        raise ValueError("DEMO_SITE_URL is required: canonical URLs and the sitemap need the site's public address")
    return site_url.rstrip("/") + "/"


def _description_of(content_md: str) -> str:
    text = markdown_to_plain(content_md)
    if len(text) <= DESCRIPTION_MAX_LEN:
        return text
    return text[:DESCRIPTION_MAX_LEN - 1].rstrip() + "…"


def _with_meta(shell: str, *, title: str, description: str, url: str, image: str) -> str:
    attr = html.escape
    tags = [
        f"<title>{attr(title)}</title>",
        f'<meta name="description" content="{attr(description)}" />',
        f'<link rel="canonical" href="{attr(url)}" />',
        '<meta property="og:type" content="website" />',
        f'<meta property="og:title" content="{attr(title)}" />',
        f'<meta property="og:description" content="{attr(description)}" />',
        f'<meta property="og:url" content="{attr(url)}" />',
        f'<meta property="og:image" content="{attr(image)}" />',
        '<meta name="twitter:card" content="summary_large_image" />',
    ]
    return shell.replace(SHELL_TITLE, "\n    ".join(tags))


def _sitemap(urls: list[str]) -> str:
    entries = "".join(f"  <url><loc>{xml_escape(u)}</loc></url>\n" for u in urls)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}</urlset>\n"
    )


def write_static_pages(out_dir: Path, site_url: str, pages: list[dict]) -> None:
    """Write the HTML entry points, 404 fallback, sitemap.xml and robots.txt.

    Only the demo gets these: the Docker image's index.html is shared by every
    self-hosted wiki, so project metadata or a canonical URL there would make
    search engines treat those wikis as copies of the demo.
    """
    root = _site_root(site_url)
    shell = (out_dir / "index.html").read_text(encoding="utf-8")
    if SHELL_TITLE not in shell:
        raise ValueError(f"index.html has no {SHELL_TITLE} to replace; was it already processed?")
    image = root + "logo.png"

    home = _with_meta(shell, title=SITE_TITLE, description=SITE_DESCRIPTION, url=root, image=image)
    (out_dir / "index.html").write_text(home, encoding="utf-8")
    # GitHub Pages serves 404.html for unknown paths; making it the SPA shell
    # lets the app's other routes load instead of a 404.
    (out_dir / "404.html").write_text(home, encoding="utf-8")

    page_dir = out_dir / "page"
    page_dir.mkdir(exist_ok=True)
    urls = [root]
    for p in pages:
        slug = quote(p["slug"], safe="")
        url = f"{root}page/{slug}"
        # GitHub Pages serves page/<slug>.html at /page/<slug> without a redirect.
        (page_dir / f"{slug}.html").write_text(
            _with_meta(shell, title=f"{p['title']} - JustWiki",
                       description=_description_of(p["content_md"]), url=url, image=image),
            encoding="utf-8",
        )
        urls.append(url)

    (out_dir / "sitemap.xml").write_text(_sitemap(urls), encoding="utf-8")
    (out_dir / "robots.txt").write_text(f"User-agent: *\nAllow: /\n\nSitemap: {root}sitemap.xml\n", encoding="utf-8")


def main() -> None:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "../frontend/dist").resolve()
    if not (out_dir / "index.html").is_file():
        sys.exit(f"{out_dir} has no index.html; build the frontend with VITE_DEMO=true first")

    site_url = os.environ.get("DEMO_SITE_URL", "")
    try:
        _site_root(site_url)
    except ValueError as e:
        sys.exit(str(e))

    tmp = Path(tempfile.mkdtemp(prefix="justwiki-demo-"))
    try:
        _configure_env(tmp)
        pages = asyncio.run(_snapshot(out_dir))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    write_static_pages(out_dir, site_url, pages)


if __name__ == "__main__":
    main()
