"""The built-in guide: the pages a new wiki starts with, one tree per UI language.

Shared by first-launch seeding (database.seed_welcome_page) and the static
demo (scripts/build_static_demo.py), so both show the same content. Each tree
is self-contained, so a team can move it or delete it as a whole.
"""
import json
import logging
import shutil
from pathlib import Path
from typing import Callable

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


def read_guide_page(lang: str, name: str) -> tuple[str, str]:
    """(title, content) of a guide page; the file's leading `# ` line is the title."""
    text = (GUIDE_DIR / lang / f"{name}.md").read_text(encoding="utf-8")
    first, _, rest = text.partition("\n")
    if not first.startswith("# "):
        raise ValueError(f"{lang}/{name}.md must start with a '# ' title")
    return first[2:].strip(), rest.strip() + "\n"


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
    from app.services.media_ref import parse_and_update_media_refs
    from app.services.page_slug import rewrite_page_slugs
    from app.services.search import rebuild_search_index
    from app.services.wikilink import parse_and_update_backlinks

    await insert_guide_media(db, admin_id)
    homes: dict[str, str] = {}
    seeded = []
    for lang_index, lang in enumerate(GUIDE_LANGUAGES):
        slug_map = {name: slug_for(lang, name) for name, _ in GUIDE_PAGES}
        page_ids: dict[str, int] = {}
        next_sort: dict[str | None, int] = {}
        for name, parent in GUIDE_PAGES:
            title, content = read_guide_page(lang, name)
            content = rewrite_page_slugs(content, slug_map)
            if parent is None:
                page_sort = sort_order + lang_index
            else:
                page_sort = next_sort.get(parent, 0)
                next_sort[parent] = page_sort + 1
            cursor = await db.execute(
                """INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by)
                   VALUES (?, ?, ?, ?, ?, ?)""",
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

    # Second pass so links to pages inserted later still resolve.
    for page_id, content in seeded:
        await parse_and_update_backlinks(db, page_id, content)
        await parse_and_update_media_refs(db, page_id, content)

    await db.execute(
        "INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)",
        (GUIDE_HOMES_KEY, json.dumps(homes)),
    )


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
