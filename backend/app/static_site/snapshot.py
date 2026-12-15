"""把目前資料庫的內容寫成靜態網站：前端建置結果、訪客介面會呼叫的 API 回應、每頁的 HTML 入口。

呼叫前這個程序必須已經用 env.configure_env 指向一個只有要公開內容的暫存資料庫：
這裡以匿名訪客的身分呼叫每個讀取 API，資料庫裡有什麼就輸出什麼。
"""
import html
import json
import re
import shutil
from pathlib import Path
from urllib.parse import quote, urlsplit

API_DIR = "static-api"
SEARCH_FILE = "_search.json"
SHELL_TITLE = "<title>JustWiki</title>"
DESCRIPTION_LENGTH = 160

# 不依賴頁面的端點；靜態站的前端會忽略 query，每個端點用涵蓋最廣的參數存一次。
# 不存 /templates：新增頁面才用得到，而且預設範本的建立時間每次都不同，內容沒變也會多一個 commit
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

# shell 裡指向站台根目錄的 src/href，站台放在子路徑時要加上那個路徑；`//host` 是外部網址
_ROOT_URL_ATTR_RE = re.compile(r'\b(src|href)="/(?!/)')


def site_root(site_url: str) -> str:
    """`site_url` with a trailing slash, the form canonical URLs are built on."""
    return site_url if site_url.endswith("/") else f"{site_url}/"


def base_path(site_url: str) -> str:
    """The path the site is served under, such as "/" or "/notes/"."""
    return urlsplit(site_root(site_url)).path or "/"


def out_path(root: Path, endpoint: str) -> Path:
    path = endpoint.split("?", 1)[0].strip("/")
    # 每一段各自做百分比編碼，slug 或標籤跳不出輸出目錄；前端 staticApi.js 用同樣的編碼
    parts = [quote(p, safe="") for p in path.split("/")]
    return root.joinpath(*parts[:-1], parts[-1] + ".json")


def _attr(value: str) -> str:
    return html.escape(value, quote=True)


def describe(content_md: str) -> str:
    from app.services.markdown_text import markdown_to_plain

    text = markdown_to_plain(content_md, code=False)
    if len(text) <= DESCRIPTION_LENGTH:
        return text
    return text[: DESCRIPTION_LENGTH - 1].rstrip() + "…"


def first_image(content_md: str) -> str | None:
    from app.services.media_ref import MEDIA_URL_RE

    match = MEDIA_URL_RE.search(content_md or "")
    return match.group(1) if match else None


def home_slug(site_settings: dict) -> str:
    """The page `/` opens for an English visitor, as frontend/src/hooks/useHomeSlug.js picks it."""
    welcomes = site_settings.get("welcome_page_slugs") or {}
    return site_settings.get("home_page_slug") or welcomes.get("en") or next(iter(welcomes.values()), "")


def render_shell(template: str, site_url: str, head: list[str]) -> str:
    if SHELL_TITLE not in template:
        raise ValueError(f"the frontend's index.html no longer contains {SHELL_TITLE}")
    base = base_path(site_url)
    shell = _ROOT_URL_ATTR_RE.sub(lambda m: f'{m.group(1)}="{base}', template)
    tags = [f'<meta name="justwiki-static" content="{_attr(base)}" />', *head]
    return shell.replace(SHELL_TITLE, "\n    ".join(tags))


def page_head(
    *, title: str, description: str, url: str, kind: str, image: str | None, extra: list[str] = ()
) -> list[str]:
    tags = [f"<title>{html.escape(title)}</title>"]
    if description:
        tags.append(f'<meta name="description" content="{_attr(description)}" />')
    tags += [
        f'<link rel="canonical" href="{_attr(url)}" />',
        f'<meta property="og:type" content="{kind}" />',
        f'<meta property="og:title" content="{_attr(title)}" />',
    ]
    if description:
        tags.append(f'<meta property="og:description" content="{_attr(description)}" />')
    tags.append(f'<meta property="og:url" content="{_attr(url)}" />')
    if image:
        tags.append(f'<meta property="og:image" content="{_attr(image)}" />')
    tags.append(f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}" />')
    return tags + list(extra)


def redirect_page(url: str) -> str:
    """An alias of a page: static hosts can't answer with a 301, so the page sends the browser on."""
    return (
        "<!doctype html>\n"
        '<meta charset="utf-8" />\n'
        f'<link rel="canonical" href="{_attr(url)}" />\n'
        f'<meta http-equiv="refresh" content="0; url={_attr(url)}" />\n'
        '<meta name="robots" content="noindex" />\n'
        f'<a href="{_attr(url)}">{html.escape(url)}</a>\n'
    )


def alias_files(old_path: str) -> list[str]:
    """Where an alias must be written for a static host to serve it at `/<old_path>` and `/<old_path>/`."""
    if old_path.endswith(".html"):
        return [old_path]
    return [f"{old_path}.html", f"{old_path}/index.html"]


def _copy_frontend(dist_dir: Path, out_dir: Path) -> None:
    # 預先壓縮的 .gz 是給後端送的，靜態主機自己會壓縮
    shutil.copytree(dist_dir, out_dir, ignore=shutil.ignore_patterns("*.gz"))
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")


async def _read_pages(db) -> list[dict]:
    pages = [dict(r) for r in await db.execute_fetchall(
        """SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count,
                  COALESCE((SELECT json_group_array(t.name) FROM page_tags pt
                            JOIN tags t ON t.id = pt.tag_id WHERE pt.page_id = p.id), '[]') AS tags
           FROM pages p WHERE p.deleted_at IS NULL ORDER BY p.title, p.slug"""
    )]
    for p in pages:
        p["tags"] = sorted(json.loads(p["tags"]))
    return pages


async def _read_blogs(db, site_url: str) -> list[dict]:
    """Each page that lists posts (a blog or a path in one) with every post a visitor can
    read, and a blog's feed."""
    from app.auth import anonymous_user
    from app.services import blog

    st = await blog.load_structure(db)
    listings = []
    for page in sorted(st.pages.values(), key=lambda p: p["slug"]):
        if not st.lists_posts(page["id"]):
            continue
        # 一次存下全部文章：靜態網站的前端自己分頁、篩選（staticApi.js）
        posts = await blog.list_posts(db, anonymous_user(), st, page, 1, 10**9, None, None)
        posts["per_page"] = blog.POSTS_PER_PAGE
        listings.append({
            "slug": page["slug"],
            "title": page["title"],
            "posts": posts,
            "feed": await blog.feed(db, st, page, site_root(site_url)) if page["is_blog"] else None,
        })
    return listings


async def _read_aliases(db) -> list[tuple[str, str]]:
    rows = await db.execute_fetchall(
        "SELECT r.old_path, p.slug FROM page_redirects r JOIN pages p ON p.id = r.page_id "
        "WHERE p.deleted_at IS NULL ORDER BY r.old_path"
    )
    return [(r["old_path"], r["slug"]) for r in rows]


def _write_blogs(out_dir: Path, blogs: list[dict]) -> None:
    for b in blogs:
        target = out_path(out_dir / API_DIR, f"/pages/{b['slug']}/posts")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps({"status": 200, "data": b["posts"]}, ensure_ascii=False, sort_keys=True), encoding="utf-8"
        )
        if b["feed"] is not None:
            feed = out_dir / "api" / "pages" / b["slug"] / "feed.xml"
            feed.parent.mkdir(parents=True, exist_ok=True)
            feed.write_text(b["feed"], encoding="utf-8")


async def _write_api(api_root: Path, pages: list[dict], settings_extra: dict) -> dict:
    """Store each read endpoint's response; returns the /settings response."""
    from httpx import ASGITransport, AsyncClient

    from app.main import app

    endpoints = list(GLOBAL_ENDPOINTS)
    for p in pages:
        endpoints += [f"/pages/{p['slug']}{suffix}" for suffix in PAGE_ENDPOINTS]

    site_settings = {}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://static") as client:
        for ep in endpoints:
            res = await client.get("/api" + ep)
            try:
                data = res.json()
            except ValueError:
                data = None
            if ep == "/settings":
                data = site_settings = {**data, **settings_extra}
            target = out_path(api_root, ep)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(
                json.dumps({"status": res.status_code, "data": data}, ensure_ascii=False, sort_keys=True),
                encoding="utf-8",
            )
    (api_root / SEARCH_FILE).write_text(json.dumps(pages, ensure_ascii=False), encoding="utf-8")
    return site_settings


def _write_entries(
    out_dir: Path, site_url: str, pages: list[dict], site_settings: dict, blogs: list[dict]
) -> None:
    from app.services.blog import POSTS_PER_PAGE, feed_url

    root = site_root(site_url)
    blog_of = {b["slug"]: b for b in blogs}
    post_of = {post["slug"]: post for b in blogs for post in b["posts"]["posts"]}
    template = (out_dir / "index.html").read_text(encoding="utf-8")
    site_name = site_settings.get("site_name") or "JustWiki"

    def image_url(page: dict | None) -> str | None:
        name = first_image(page["content_md"]) if page else None
        return f"{root}api/media/{name}" if name else None

    by_slug = {p["slug"]: p for p in pages}
    home = by_slug.get(home_slug(site_settings))
    (out_dir / "index.html").write_text(render_shell(template, site_url, page_head(
        title=site_name,
        description=describe(home["content_md"]) if home else "",
        url=root, kind="website", image=image_url(home),
    )), encoding="utf-8")
    (out_dir / "404.html").write_text(render_shell(
        template, site_url, [f"<title>{html.escape(site_name)}</title>", '<meta name="robots" content="noindex" />'],
    ), encoding="utf-8")

    page_dir = out_dir / "page"
    page_dir.mkdir(exist_ok=True)
    urls = [(root, None)]
    for p in pages:
        url = f"{root}page/{quote(p['slug'], safe='')}"
        urls.append((url, (p["updated_at"] or "")[:10] or None))
        extra = []
        if p["slug"] in post_of:
            post = post_of[p["slug"]]
            extra.append(f'<meta property="article:published_time" content="{post["published_at"].replace(" ", "T")}Z" />')
            extra += [f'<meta property="article:tag" content="{_attr(t)}" />' for t in post["tags"]]
        if p["slug"] in blog_of:
            b = blog_of[p["slug"]]
            if b["feed"] is not None:
                extra.append(
                    f'<link rel="alternate" type="application/atom+xml" title="{_attr(b["title"])}" '
                    f'href="{_attr(feed_url(root, b["slug"]))}" />'
                )
            pages_of_posts = -(-b["posts"]["total"] // POSTS_PER_PAGE)
            urls += [(f"{url}?page={n}", None) for n in range(2, pages_of_posts + 1)]
        (page_dir / f"{quote(p['slug'], safe='')}.html").write_text(render_shell(template, site_url, page_head(
            title=f"{p['title']} - {site_name}",
            description=describe(p["content_md"]),
            url=url, kind="article", image=image_url(p), extra=extra,
        )), encoding="utf-8")

    entries = "".join(
        f"  <url><loc>{html.escape(url)}</loc>{f'<lastmod>{lastmod}</lastmod>' if lastmod else ''}</url>\n"
        for url, lastmod in urls
    )
    (out_dir / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}</urlset>\n",
        encoding="utf-8",
    )
    (out_dir / "robots.txt").write_text(
        f"User-agent: *\nAllow: /\n\nSitemap: {root}sitemap.xml\n", encoding="utf-8"
    )


async def write_site(out_dir: Path, dist_dir: Path, site_url: str, settings_extra: dict | None = None) -> None:
    """Write the static site for this process's database into `out_dir`, which must not exist yet."""
    from app.config import settings
    from app.database import boot_db_context, close_db

    _copy_frontend(dist_dir, out_dir)
    # 連線池的執行緒不是 daemon：出錯時沒關掉，程序會停在結束前
    try:
        async with boot_db_context() as db:
            pages = await _read_pages(db)
            blogs = await _read_blogs(db, site_url)
            aliases = await _read_aliases(db)
        await close_db()
        site_settings = await _write_api(out_dir / API_DIR, pages, settings_extra or {})
    finally:
        await close_db()

    media_dir = Path(settings.MEDIA_DIR)
    if media_dir.is_dir():
        shutil.copytree(media_dir, out_dir / "api" / "media")
    _write_blogs(out_dir, blogs)
    _write_entries(out_dir, site_url, pages, site_settings, blogs)
    for old_path, slug in aliases:
        for name in alias_files(old_path):
            target = out_dir / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(redirect_page(f"{site_root(site_url)}page/{slug}"), encoding="utf-8")
