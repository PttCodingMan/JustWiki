"""demo 站的使用說明：每種介面語言一棵樹，掛在新 wiki 第一頁的信底下。

只有靜態 demo（scripts/build_static_demo.py）會種這些頁面；新安裝的 wiki 只有
app/welcome.py 的那封信。樹的根就是那封信（"index"），其餘頁面是它的子頁。
"""
from pathlib import Path
from typing import Callable

from app.welcome import WELCOME_LANGUAGES, insert_welcome_pages, read_welcome_page

GUIDE_DIR = Path(__file__).parent / "guide"

# Must match the UI languages in frontend/src/locales (tests/test_demo_guide.py).
GUIDE_LANGUAGES = WELCOME_LANGUAGES

# (name, parent name): the same tree in every language, parents before
# children, siblings in this order. Files live at <GUIDE_DIR>/<lang>/<name>.md
# and link to each other as [[name]] or [[name|text]]. "index" is the letter
# (app/seed/welcome/<lang>.md), the root the others hang under.
GUIDE_PAGES = [
    ("index", None),
    ("tour", "index"),
    ("quick-start", "index"),
    ("shortcuts", "quick-start"),
    ("editor", "index"),
    ("links", "index"),
    ("rich-content", "index"),
    ("typesetting", "rich-content"),
    ("mermaid", "rich-content"),
    ("mindmap", "rich-content"),
    ("organize", "index"),
    ("browse", "index"),
    ("profile", "index"),
    ("collaboration", "index"),
    ("permissions", "index"),
    ("install", "index"),
    ("migrate", "index"),
    ("admin", "index"),
    ("backup", "admin"),
    ("mcp", "index"),
    ("developer", "index"),
]


def read_guide_page(lang: str, name: str) -> tuple[str, str]:
    """(title, content) of a guide page; the file's leading `# ` line is the title."""
    if name == "index":
        return read_welcome_page(lang)
    text = (GUIDE_DIR / lang / f"{name}.md").read_text(encoding="utf-8")
    first, _, rest = text.partition("\n")
    if not first.startswith("# "):
        raise ValueError(f"{lang}/{name}.md must start with a '# ' title")
    return first[2:].strip(), rest.strip() + "\n"


def render_guide_page(lang: str, name: str, slugs: dict[str, str]) -> tuple[str, str]:
    """(title, content) of a guide page with its links pointing at `slugs` ({name: slug})."""
    from app.services.page_slug import rewrite_page_slugs

    title, content = read_guide_page(lang, name)
    return title, rewrite_page_slugs(content, slugs)


async def insert_demo_guide(db, admin_id, slug_for: Callable[[str, str], str]) -> None:
    """Insert every language's letter as a root page, then its guide pages under it.

    `slug_for(lang, name)` gives each page its slug. Does not commit.
    """
    from app.services.search import rebuild_search_index

    await insert_welcome_pages(db, admin_id, lambda lang: slug_for(lang, "index"))

    written: list[tuple[int, str]] = []
    for lang in GUIDE_LANGUAGES:
        slug_map = {name: slug_for(lang, name) for name, _ in GUIDE_PAGES}
        root = await db.execute_fetchall(
            "SELECT id FROM pages WHERE slug = ?", (slug_map["index"],)
        )
        page_ids: dict[str, int] = {"index": root[0]["id"]}
        next_sort: dict[str, int] = {}
        for name, parent in GUIDE_PAGES:
            if parent is None:
                continue
            title, content = render_guide_page(lang, name, slug_map)
            page_sort = next_sort.get(parent, 0)
            next_sort[parent] = page_sort + 1
            cursor = await db.execute(
                """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (slug_map[name], title, content, page_ids[parent], page_sort, admin_id),
            )
            page_ids[name] = cursor.lastrowid
            await db.execute(
                """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
                   VALUES (?, ?, ?, ?, 1)""",
                (cursor.lastrowid, title, content, admin_id),
            )
            await rebuild_search_index(db, cursor.lastrowid, title, content)
            written.append((cursor.lastrowid, content))

    # 全部寫完才解析連結，指向後面頁面的連結才找得到
    await _update_links(db, written)


async def _update_links(db, pages: list[tuple[int, str]]) -> None:
    """Backlinks and media references of (page id, content)."""
    from app.services.media_ref import parse_and_update_media_refs
    from app.services.wikilink import parse_and_update_backlinks

    for page_id, content in pages:
        await parse_and_update_backlinks(db, page_id, content)
        await parse_and_update_media_refs(db, page_id, content)
