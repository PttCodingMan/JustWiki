"""The built-in guide: the pages a new wiki starts with, one tree per UI language.

Shared by first-launch seeding (database.seed_welcome_page) and the static
demo (scripts/build_static_demo.py), so both show the same content. Each tree
is self-contained, so a team can move it or delete it as a whole.
demo 另外在導覽頁最前面接上寫給評估者的開場（app/seed/demo/），只有 demo 有。

Guide pages are read-only (pages.is_guide): on every start update_guide writes
the guide this release ships into each guide page still in the wiki, wherever
it was moved, and adds the pages a newer guide has.
"""
import json
import logging
import re
import shutil
from pathlib import Path
from typing import Callable

from fastapi import HTTPException

logger = logging.getLogger(__name__)

GUIDE_DIR = Path(__file__).parent / "seed" / "guide"
GUIDE_MEDIA_DIR = GUIDE_DIR / "media"

# Must match the UI languages in frontend/src/locales (tests/test_guide.py).
# The roots are siblings in this order.
GUIDE_LANGUAGES = ("en", "zh-TW", "ja", "ko")

# (name, parent name): the same tree in every language, parents before
# children, siblings in this order. Files live at <GUIDE_DIR>/<lang>/<name>.md
# and link to each other as [[name]] or [[name|text]].
GUIDE_PAGES = [
    ("index", None),
    ("tour", "index"),
    ("install", "index"),
    ("quick-start", "index"),
    ("shortcuts", "quick-start"),
    ("editor", "index"),
    ("rich-content", "index"),
    ("typesetting", "index"),
    ("mermaid", "index"),
    ("mindmap", "index"),
    ("links", "index"),
    ("organize", "index"),
    ("browse", "index"),
    ("collaboration", "index"),
    ("permissions", "index"),
    ("mcp", "index"),
    ("admin", "index"),
    ("migrate", "index"),
    ("developer", "index"),
]

# site_settings key: {language: slug of that language's guide root}.
GUIDE_HOMES_KEY = "guide_home_slugs"

# site_settings key: {language: {page name: {"slug": slug or None}}}.
# Every guide page this wiki was given, so a page a team purged is not added
# back. A slug of None is a page that was never created here (its parent was gone).
GUIDE_PAGES_KEY = "guide_pages"


def read_guide_page(lang: str, name: str) -> tuple[str, str]:
    """(title, content) of a guide page; the file's leading `# ` line is the title."""
    text = (GUIDE_DIR / lang / f"{name}.md").read_text(encoding="utf-8")
    first, _, rest = text.partition("\n")
    if not first.startswith("# "):
        raise ValueError(f"{lang}/{name}.md must start with a '# ' title")
    return first[2:].strip(), rest.strip() + "\n"


def render_guide_page(lang: str, name: str, slugs: dict[str, str]) -> tuple[str, str]:
    """(title, content) of a guide page with its links pointing at `slugs` ({name: slug}).

    Links to guide pages missing from `slugs` become their text, and embeds of
    them are left out, so a page a team purged does not leave broken links.
    """
    from app.services.page_slug import rewrite_page_slugs

    title, content = read_guide_page(lang, name)
    missing = [n for n, _ in GUIDE_PAGES if n not in slugs]
    if missing:
        names = "|".join(re.escape(n) for n in missing)
        content = re.sub(
            rf"(!?)\[\[\s*({names})\s*(?:\|([^\]\n]*))?\]\]",
            lambda m: "" if m.group(1) else (m.group(3) or m.group(2)),
            content,
        )
    return title, rewrite_page_slugs(content, slugs)


async def insert_guide_media(db, admin_id) -> None:
    """Copy the photos the guide shows into the media dir and add them to the media library.

    Like the logo this is best effort: a photo that cannot be copied is left
    out, so a read-only media volume does not stop the first launch.
    """
    from app.config import settings

    media_dir = Path(settings.MEDIA_DIR).resolve()
    for src in sorted(GUIDE_MEDIA_DIR.glob("*.jpg")):
        dst = media_dir / src.name
        try:
            media_dir.mkdir(parents=True, exist_ok=True)
            if not dst.exists():
                shutil.copy2(src, dst)
        except OSError:
            logger.warning("Seeding guide photo %s failed", src.name, exc_info=True)
            continue
        # 回收桶清空後會重新種導覽，那時照片的 media 列可能還在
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


async def insert_guide(db, admin_id, slug_for: Callable[[str, str], str], sort_order: int = 0) -> None:
    """Insert every language's guide tree as root pages from `sort_order` on.

    `slug_for(lang, name)` gives each page its slug. Each root is recorded as
    its language's guide home. Does not commit.
    """
    from app.services.search import rebuild_search_index

    await insert_guide_media(db, admin_id)
    homes: dict[str, str] = {}
    record: dict[str, dict] = {}
    seeded = []
    for lang_index, lang in enumerate(GUIDE_LANGUAGES):
        slug_map = {name: slug_for(lang, name) for name, _ in GUIDE_PAGES}
        page_ids: dict[str, int] = {}
        next_sort: dict[str | None, int] = {}
        record[lang] = {}
        for name, parent in GUIDE_PAGES:
            title, content = render_guide_page(lang, name, slug_map)
            record[lang][name] = {"slug": slug_map[name]}
            if parent is None:
                page_sort = sort_order + lang_index
            else:
                page_sort = next_sort.get(parent, 0)
                next_sort[parent] = page_sort + 1
            cursor = await db.execute(
                """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by, is_guide)
                   VALUES (?, ?, ?, ?, ?, ?, 1)""",
                (slug_map[name], title, content, page_ids.get(parent), page_sort, admin_id),
            )
            page_ids[name] = cursor.lastrowid
            await db.execute(
                """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
                   VALUES (?, ?, ?, ?, 1)""",
                (cursor.lastrowid, title, content, admin_id),
            )
            await rebuild_search_index(db, cursor.lastrowid, title, content)
            seeded.append((cursor.lastrowid, content))
        homes[lang] = slug_map[GUIDE_PAGES[0][0]]

    await _update_links(db, seeded)
    await _write_setting(db, GUIDE_HOMES_KEY, homes)
    await _write_setting(db, GUIDE_PAGES_KEY, record)


async def _update_links(db, pages: list[tuple[int, str]]) -> None:
    """Backlinks and media references of (page id, content); after all are written,
    so links to pages written later still resolve."""
    from app.services.media_ref import parse_and_update_media_refs
    from app.services.wikilink import parse_and_update_backlinks

    for page_id, content in pages:
        await parse_and_update_backlinks(db, page_id, content)
        await parse_and_update_media_refs(db, page_id, content)


async def _read_setting(db, key: str):
    rows = await db.execute_fetchall("SELECT value FROM site_settings WHERE key = ?", (key,))
    if not rows:
        return None
    try:
        return json.loads(rows[0]["value"])
    except ValueError:
        return None


async def _write_setting(db, key: str, value) -> None:
    await db.execute(
        "INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)",
        (key, json.dumps(value, ensure_ascii=False)),
    )


async def _make_room(db, parent_id: int, name: str, slugs: dict[str, str]) -> int:
    """sort_order for a new guide page: before the next guide sibling it has, else last."""
    parent = dict(GUIDE_PAGES)[name]
    siblings = [n for n, p in GUIDE_PAGES if p == parent]
    later = [slugs[n] for n in siblings[siblings.index(name) + 1:] if n in slugs]
    if later:
        placeholders = ",".join("?" * len(later))
        rows = await db.execute_fetchall(
            f"""SELECT MIN(sort_order) AS s FROM pages
                WHERE parent_id = ? AND deleted_at IS NULL AND slug IN ({placeholders})""",
            (parent_id, *later),
        )
        if rows[0]["s"] is not None:
            await db.execute(
                "UPDATE pages SET sort_order = sort_order + 1 WHERE parent_id = ? AND sort_order >= ?",
                (parent_id, rows[0]["s"]),
            )
            return rows[0]["s"]
    rows = await db.execute_fetchall(
        "SELECT MAX(sort_order) AS s FROM pages WHERE parent_id = ?", (parent_id,)
    )
    return (rows[0]["s"] if rows[0]["s"] is not None else -1) + 1


async def update_guide(db) -> int:
    """Write this release's guide into each guide page still in the wiki. Does not commit.

    A guide page is rewritten in place as a new version when the shipped guide
    differs. Pages in the trash wait until they are restored; pages that are no
    longer guide pages are left alone. Pages the new guide adds are created where
    they belong in the tree, as long as their parent page is still there; a page
    the guide added once is never added again. Returns how many pages changed.
    """
    from app.services.page_slug import new_page_slug
    from app.services.search import rebuild_search_index

    homes = await read_guide_homes(db)
    if not homes:
        return 0
    record = await _read_setting(db, GUIDE_PAGES_KEY)
    admin_rows = await db.execute_fetchall(
        "SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1"
    )
    admin_id = admin_rows[0]["id"] if admin_rows else None
    parent_of = dict(GUIDE_PAGES)

    written: list[tuple[int, str]] = []
    for lang in GUIDE_LANGUAGES:
        if lang not in homes:
            continue
        pages = record[lang]

        rows = {}
        known = [e["slug"] for e in pages.values() if e["slug"]]
        if known:
            placeholders = ",".join("?" * len(known))
            rows = {
                r["slug"]: dict(r) for r in await db.execute_fetchall(
                    f"""SELECT id, slug, title, content_md, version, deleted_at, is_guide FROM pages
                        WHERE slug IN ({placeholders})""",
                    known,
                )
            }
        # Pages in the trash keep their links: restoring them brings the links back.
        slugs = {
            name: e["slug"] for name, e in pages.items() if e["slug"] in rows
        }

        # Pages this guide adds: given a slug first, so every page can link to them.
        added = []
        for name, parent in GUIDE_PAGES:
            if name in pages:
                continue
            parent_row = rows.get(slugs.get(parent))
            if parent is None or not parent_row or parent_row["deleted_at"]:
                pages[name] = {"slug": None}
                continue
            slugs[name] = new_page_slug()
            pages[name] = {"slug": slugs[name]}
            added.append(name)

        for name in added:
            title, content = render_guide_page(lang, name, slugs)
            parent_id = rows[slugs[parent_of[name]]]["id"]
            sort_order = await _make_room(db, parent_id, name, slugs)
            cursor = await db.execute(
                """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by, is_guide)
                   VALUES (?, ?, ?, ?, ?, ?, 1)""",
                (slugs[name], title, content, parent_id, sort_order, admin_id),
            )
            await db.execute(
                """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
                   VALUES (?, ?, ?, ?, 1)""",
                (cursor.lastrowid, title, content, admin_id),
            )
            await rebuild_search_index(db, cursor.lastrowid, title, content)
            rows[slugs[name]] = {"id": cursor.lastrowid, "deleted_at": None}
            written.append((cursor.lastrowid, content))

        for name, _ in GUIDE_PAGES:
            page = rows.get(pages[name]["slug"])
            if name in added or not page or page["deleted_at"] or not page["is_guide"]:
                continue
            title, content = render_guide_page(lang, name, slugs)
            if (title, content) == (page["title"], page["content_md"]):
                continue
            version = page["version"] + 1
            await db.execute(
                """UPDATE pages SET title = ?, content_md = ?, version = ?, updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (title, content, version, page["id"]),
            )
            await db.execute(
                """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
                   VALUES (?, ?, ?, ?, ?)""",
                (page["id"], title, content, admin_id, version),
            )
            await rebuild_search_index(db, page["id"], title, content)
            written.append((page["id"], content))

    if written:
        await insert_guide_media(db, admin_id)
        await _update_links(db, written)
    await _write_setting(db, GUIDE_PAGES_KEY, record)
    return len(written)


async def read_guide_homes(db) -> dict[str, str]:
    """{language: root slug} for the guide trees whose root is still in the wiki."""
    rows = await db.execute_fetchall(
        "SELECT value FROM site_settings WHERE key = ?", (GUIDE_HOMES_KEY,)
    )
    if not rows:
        return {}
    try:
        homes = json.loads(rows[0]["value"])
    except ValueError:
        return {}
    if not isinstance(homes, dict):
        return {}
    slugs = [s for s in homes.values() if isinstance(s, str)]
    if not slugs:
        return {}
    placeholders = ",".join("?" * len(slugs))
    live = {
        r["slug"] for r in await db.execute_fetchall(
            f"SELECT slug FROM pages WHERE deleted_at IS NULL AND slug IN ({placeholders})",
            slugs,
        )
    }
    return {lang: slug for lang, slug in homes.items() if slug in live}


def require_editable(page: dict) -> None:
    """Refuse a change to a guide page's title or content: each start writes them again."""
    if page["is_guide"]:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "guide_page_read_only",
                "message": "Built-in guide pages are read-only. Copy the page to make your own version.",
            },
        )
