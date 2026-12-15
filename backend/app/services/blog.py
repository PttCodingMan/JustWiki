"""部落格：標成部落格的頁面（pages.is_blog），它的直接子頁面就是文章。

文章依發布日期排序：pages.published_at，沒填時用建立時間。列表、前後篇都只算讀者讀得到
的文章；feed 只放公開頁面，規則和靜態網站相同（sync_export.select_pages）。
"""
import re
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from fastapi import HTTPException

from app.services import sync_export
from app.services.acl import build_id_clause, list_readable_page_ids
from app.services.markdown_text import markdown_to_plain
from app.services.page_tags import names_by_page

POST_DATE = "COALESCE(p.published_at, p.created_at)"
EXCERPT_LENGTH = 200
POSTS_PER_PAGE = 20
_SPACE_AFTER_CJK_PUNCTUATION = re.compile(r"(?<=[。！？；：」』）])\s+")
FEED_ENTRIES = 50


def to_db_time(value: datetime) -> str:
    """The `YYYY-MM-DD HH:MM:SS` UTC form SQLite's CURRENT_TIMESTAMP writes."""
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value.strftime("%Y-%m-%d %H:%M:%S")


def excerpt(content_md: str) -> str:
    # 摘要只取段落：小標題接在句子中間讀起來像斷掉的句子
    text = markdown_to_plain(content_md, code=False, headings=False)
    # 段落之間接上的空白，在中文的全形標點後面是多出來的
    text = _SPACE_AFTER_CJK_PUNCTUATION.sub("", text)
    if len(text) <= EXCERPT_LENGTH:
        return text
    return text[: EXCERPT_LENGTH - 1].rstrip() + "…"


async def _readable_posts(db, user: dict, blog_id: int) -> list[dict]:
    """Every post of the blog the user can read, newest first."""
    readable = await list_readable_page_ids(db, user)
    clause, params = build_id_clause(readable, column="p.id")
    rows = await db.execute_fetchall(
        f"""SELECT p.id, p.slug, p.title, p.content_md, {POST_DATE} AS post_date
            FROM pages p
            WHERE p.parent_id = ? AND p.deleted_at IS NULL AND {clause}
            ORDER BY post_date DESC, p.id DESC""",
        [blog_id] + params,
    )
    return [dict(r) for r in rows]


async def require_blog(db, slug: str) -> dict:
    rows = await db.execute_fetchall(
        "SELECT * FROM pages WHERE slug = ? AND deleted_at IS NULL AND is_blog = 1", (slug,)
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Blog not found")
    return dict(rows[0])


async def list_posts(
    db, user: dict, blog: dict, page: int, per_page: int, tag: str | None, year: int | None
) -> dict:
    posts = await _readable_posts(db, user, blog["id"])
    tags = await names_by_page(db, [p["id"] for p in posts])
    tag_counts: dict[str, int] = {}
    year_counts: dict[int, int] = {}
    for p in posts:
        p["tags"] = tags.get(p["id"], [])
        for name in p["tags"]:
            tag_counts[name] = tag_counts.get(name, 0) + 1
        y = int(p["post_date"][:4])
        year_counts[y] = year_counts.get(y, 0) + 1

    chosen = [
        p for p in posts
        if (tag is None or tag in p["tags"]) and (year is None or p["post_date"].startswith(f"{year:04d}"))
    ]
    start = (page - 1) * per_page
    return {
        "posts": [
            {
                "slug": p["slug"],
                "title": p["title"],
                "published_at": p["post_date"],
                "tags": p["tags"],
                "excerpt": excerpt(p["content_md"]),
            }
            for p in chosen[start:start + per_page]
        ],
        "total": len(chosen),
        "page": page,
        "per_page": per_page,
        "tags": [{"name": n, "count": c} for n, c in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "years": [{"year": y, "count": c} for y, c in sorted(year_counts.items(), reverse=True)],
    }


async def post_context(db, user: dict, page: dict) -> dict | None:
    """For a post: its blog, its publish date and the readable posts before and after it."""
    if page.get("parent_id") is None:
        return None
    rows = await db.execute_fetchall(
        "SELECT id, slug, title FROM pages WHERE id = ? AND deleted_at IS NULL AND is_blog = 1",
        (page["parent_id"],),
    )
    if not rows:
        return None
    posts = await _readable_posts(db, user, rows[0]["id"])
    index = next((i for i, p in enumerate(posts) if p["id"] == page["id"]), None)
    if index is None:
        return None

    def brief(i: int) -> dict | None:
        return {"slug": posts[i]["slug"], "title": posts[i]["title"]} if 0 <= i < len(posts) else None

    return {
        "slug": rows[0]["slug"],
        "title": rows[0]["title"],
        "published_at": posts[index]["post_date"],
        # 列表新到舊：前一篇是比較舊的那篇
        "previous": brief(index + 1),
        "next": brief(index - 1),
    }


def feed_url(site_root: str, slug: str) -> str:
    # 線上和靜態網站同一個路徑：靜態網站把 feed 寫在這個位置
    return f"{site_root}api/pages/{slug}/feed.xml"


def _atom_time(value: str) -> str:
    return value.replace(" ", "T") + "Z"


async def feed(db, blog: dict, site_root: str) -> str | None:
    """Atom feed of the blog's public posts; None when the blog itself is not public.

    `site_root` ends with a slash; links point at `<site_root>page/<slug>`.
    """
    selection = await sync_export.select_pages(db, "public", None)
    public = {p["id"] for p in selection.exported}
    if blog["id"] not in public:
        return None
    rows = await db.execute_fetchall(
        f"""SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, {POST_DATE} AS post_date
            FROM pages p WHERE p.parent_id = ? AND p.deleted_at IS NULL
            ORDER BY post_date DESC, p.id DESC""",
        (blog["id"],),
    )
    posts = [dict(r) for r in rows if r["id"] in public][:FEED_ENTRIES]
    tags = await names_by_page(db, [p["id"] for p in posts])
    blog_url = f"{site_root}page/{blog['slug']}"
    updated = max([p["updated_at"] for p in posts] + [blog["updated_at"]])
    entries = []
    for p in posts:
        url = f"{site_root}page/{p['slug']}"
        categories = "".join(f'<category term="{escape(t, {chr(34): "&quot;"})}"/>' for t in tags.get(p["id"], []))
        entries.append(
            "  <entry>\n"
            f"    <id>{escape(url)}</id>\n"
            f"    <title>{escape(p['title'])}</title>\n"
            f'    <link href="{escape(url)}"/>\n'
            f"    <published>{_atom_time(p['post_date'])}</published>\n"
            f"    <updated>{_atom_time(p['updated_at'])}</updated>\n"
            f"    <summary>{escape(excerpt(p['content_md']))}</summary>\n"
            f"    {categories}\n"
            "  </entry>\n"
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<feed xmlns="http://www.w3.org/2005/Atom">\n'
        f"  <id>{escape(blog_url)}</id>\n"
        f"  <title>{escape(blog['title'])}</title>\n"
        f'  <link href="{escape(blog_url)}"/>\n'
        f'  <link rel="self" href="{escape(feed_url(site_root, blog["slug"]))}"/>\n'
        f"  <updated>{_atom_time(updated)}</updated>\n"
        f"{''.join(entries)}"
        "</feed>\n"
    )
