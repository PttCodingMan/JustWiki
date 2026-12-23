"""部落格：標成部落格的頁面（pages.is_blog）底下，整棵樹的葉子都是文章，中間的頁面只是路徑。

文章依發布日期排序：pages.published_at，沒填時用建立時間。部落格和它的路徑頁都會列出底下的
文章；前後篇以整個部落格的時間順序為準。列表、前後篇都只算讀者讀得到的文章；feed 只放公開
頁面，規則和靜態網站相同（sync_export.select_pages）。部落格裡面再有部落格時，那一棵歸它自己。
"""
import re
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from fastapi import HTTPException

from app.services import sync_export
from app.services.acl import MAX_PAGE_ANCESTORS, build_id_clause, list_readable_page_ids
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


class Structure:
    """The live page tree, enough to tell posts from paths."""

    def __init__(self, rows):
        self.pages = {r["id"]: dict(r) for r in rows}
        self.children: dict[int, list[int]] = {}
        for r in self.pages.values():
            if r["parent_id"] in self.pages:
                self.children.setdefault(r["parent_id"], []).append(r["id"])

    def posts_under(self, root_id: int) -> list[int]:
        """The leaves below `root_id`, not entering blogs nested inside it."""
        posts, pending, seen = [], list(self.children.get(root_id, [])), {root_id}
        while pending:
            page_id = pending.pop()
            if page_id in seen or self.pages[page_id]["is_blog"]:
                continue
            seen.add(page_id)
            kids = self.children.get(page_id)
            if kids:
                pending.extend(kids)
            else:
                posts.append(page_id)
        return posts

    def blog_above(self, page_id: int) -> dict | None:
        """The nearest blog among the page's ancestors."""
        seen = {page_id}
        parent = self.pages[page_id]["parent_id"]
        while parent in self.pages and parent not in seen:
            if self.pages[parent]["is_blog"]:
                return self.pages[parent]
            seen.add(parent)
            parent = self.pages[parent]["parent_id"]
        return None

    def lists_posts(self, page_id: int) -> bool:
        """A blog, or a path inside one: a page with subpages below a blog."""
        page = self.pages[page_id]
        return bool(page["is_blog"]) or (page_id in self.children and self.blog_above(page_id) is not None)

    def is_post(self, page_id: int) -> bool:
        page = self.pages[page_id]
        return not page["is_blog"] and page_id not in self.children and self.blog_above(page_id) is not None

    def all_posts(self) -> set[int]:
        return {p for b in self.pages.values() if b["is_blog"] for p in self.posts_under(b["id"])}


async def load_structure(db) -> Structure:
    return Structure(await db.execute_fetchall(
        "SELECT id, slug, title, parent_id, is_blog FROM pages WHERE deleted_at IS NULL"
    ))


# 每次讀頁面都會用到下面兩個，所以只讀需要的那幾頁，不像 load_structure 讀整個 wiki。
# deleted_at 前面的 + 讓 SQLite 不用 idx_pages_deleted，否則它會掃過所有沒刪除的頁面
async def _structure_around(db, page_id: int) -> Structure:
    """The page, its ancestors and one of its subpages: enough for the
    `Structure` questions about that page itself."""
    return Structure(await db.execute_fetchall(
        f"""WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ? AND deleted_at IS NULL
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM chain c JOIN pages p ON p.id = c.parent_id
               WHERE p.deleted_at IS NULL AND c.depth < {MAX_PAGE_ANCESTORS}
             )
             SELECT id, slug, title, parent_id, is_blog FROM pages
             WHERE id IN (SELECT id FROM chain)
                OR id = (SELECT id FROM pages WHERE parent_id = ? AND +deleted_at IS NULL LIMIT 1)""",
        (page_id, page_id),
    ))


async def _structure_below(db, root_id: int) -> Structure:
    """The live pages from `root_id` down."""
    return Structure(await db.execute_fetchall(
        f"""WITH RECURSIVE sub(id, depth) AS (
               SELECT id, 0 FROM pages WHERE id = ? AND deleted_at IS NULL
               UNION ALL
               SELECT p.id, s.depth + 1
               FROM sub s JOIN pages p ON p.parent_id = s.id
               WHERE +p.deleted_at IS NULL AND s.depth < {MAX_PAGE_ANCESTORS}
             )
             SELECT id, slug, title, parent_id, is_blog FROM pages WHERE id IN (SELECT id FROM sub)""",
        (root_id,),
    ))


async def _posts(db, ids: list[int], readable: set[int] | None, *, content: bool = True) -> list[dict]:
    """The posts among `ids` (readable ones only, unless `readable` is None), newest first."""
    chosen = [i for i in ids if readable is None or i in readable]
    clause, params = build_id_clause(chosen, column="p.id")
    rows = await db.execute_fetchall(
        f"""SELECT p.id, p.slug, p.title, {"p.content_md, " if content else ""}p.updated_at, {POST_DATE} AS post_date
            FROM pages p WHERE {clause}
            ORDER BY post_date DESC, p.id DESC""",
        params,
    )
    return [dict(r) for r in rows]


async def require_listing(db, slug: str) -> tuple[Structure, dict]:
    """The blog or path page `slug`, which lists posts; 404 for any other page."""
    st = await load_structure(db)
    page = next((p for p in st.pages.values() if p["slug"] == slug), None)
    if page is None or not st.lists_posts(page["id"]):
        raise HTTPException(status_code=404, detail="Blog not found")
    return st, page


async def require_blog(db, slug: str) -> tuple[Structure, dict]:
    st = await load_structure(db)
    page = next((p for p in st.pages.values() if p["slug"] == slug and p["is_blog"]), None)
    if page is None:
        raise HTTPException(status_code=404, detail="Blog not found")
    return st, page


async def list_posts(
    db, user: dict, st: Structure, listing: dict, page: int, per_page: int, tag: str | None, year: int | None
) -> dict:
    posts = await _posts(db, st.posts_under(listing["id"]), await list_readable_page_ids(db, user))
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


async def page_details(db, user: dict, page: dict) -> dict:
    """`post_list` (the page lists posts) and `blog` (for a post: its blog, date and neighbours)."""
    st = await _structure_around(db, page["id"])
    if page["id"] not in st.pages:
        return {"post_list": False, "blog": None}
    details = {"post_list": st.lists_posts(page["id"]), "blog": None}
    if not st.is_post(page["id"]):
        return details
    blog = st.blog_above(page["id"])
    in_blog = (await _structure_below(db, blog["id"])).posts_under(blog["id"])
    posts = await _posts(db, in_blog, await list_readable_page_ids(db, user), content=False)
    index = next((i for i, p in enumerate(posts) if p["id"] == page["id"]), None)
    if index is None:
        return details

    def brief(i: int) -> dict | None:
        return {"slug": posts[i]["slug"], "title": posts[i]["title"]} if 0 <= i < len(posts) else None

    details["blog"] = {
        "slug": blog["slug"],
        "title": blog["title"],
        "published_at": posts[index]["post_date"],
        # 列表新到舊：前一篇是比較舊的那篇
        "previous": brief(index + 1),
        "next": brief(index - 1),
    }
    return details


def feed_url(site_root: str, slug: str) -> str:
    # 線上和靜態網站同一個路徑：靜態網站把 feed 寫在這個位置
    return f"{site_root}api/pages/{slug}/feed.xml"


def _atom_time(value: str) -> str:
    return value.replace(" ", "T") + "Z"


async def feed(db, st: Structure, blog: dict, site_root: str) -> str | None:
    """Atom feed of the blog's public posts; None when the blog itself is not public.

    `site_root` ends with a slash; links point at `<site_root>page/<slug>`.
    """
    selection = await sync_export.select_pages(db, "public", None)
    public = {p["id"] for p in selection.exported}
    if blog["id"] not in public:
        return None
    posts = (await _posts(db, st.posts_under(blog["id"]), public))[:FEED_ENTRIES]
    tags = await names_by_page(db, [p["id"] for p in posts])
    updated_rows = await db.execute_fetchall("SELECT updated_at FROM pages WHERE id = ?", (blog["id"],))
    blog_url = f"{site_root}page/{blog['slug']}"
    updated = max([p["updated_at"] for p in posts] + [updated_rows[0]["updated_at"]])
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
