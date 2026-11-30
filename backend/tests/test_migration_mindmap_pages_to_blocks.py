import os
import tempfile

import aiosqlite
import pytest

from app.database import SCHEMA_SQL, _ensure_fts5_index
from app.migrations import _m009_page_type, _m011_mindmap_layout, run_migrations


async def _open_db():
    """A database as it looked before mindmap pages were folded into articles."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    db = await aiosqlite.connect(path)
    db.row_factory = aiosqlite.Row
    for statement in SCHEMA_SQL.split(";"):
        if statement.strip():
            await db.execute(statement)
    await _m009_page_type(db)
    await _m011_mindmap_layout(db)
    await db.execute("CREATE INDEX IF NOT EXISTS idx_pages_type ON pages(page_type)")
    await _ensure_fts5_index(db)
    return db, path


async def _page(db, slug, title, content, page_type="mindmap", layout=None, deleted=False):
    cur = await db.execute(
        "INSERT INTO pages (slug, title, content_md, page_type, mindmap_layout, deleted_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (slug, title, content, page_type, layout, "2026-11-01" if deleted else None),
    )
    await db.execute(
        "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, ?, ?, 1)",
        (cur.lastrowid, title, content),
    )
    return cur.lastrowid


async def _content(db, page_id):
    rows = await db.execute_fetchall("SELECT content_md FROM pages WHERE id = ?", (page_id,))
    return rows[0]["content_md"]


async def _migrate(pages):
    """Insert `pages` (kwargs for _page), run migrations, return (db, path, ids)."""
    db, path = await _open_db()
    try:
        ids = [await _page(db, **p) for p in pages]
        await db.commit()
        assert 19 in await run_migrations(db)
    except BaseException:
        await _close(db, path)
        raise
    return db, path, ids


async def _close(db, path):
    await db.close()
    os.remove(path)


@pytest.mark.asyncio
async def test_page_with_its_own_root_heading_is_wrapped_as_is():
    db, path, [pid] = await _migrate([
        dict(slug="aaaaaaaa", title="Ignored", content="# Plan\n\n## Build\n\n## Ship\n", layout="radial"),
    ])
    try:
        assert await _content(db, pid) == "```mindmap radial\n# Plan\n\n## Build\n\n## Ship\n```\n"
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_page_without_layout_gets_the_default_layout():
    db, path, [pid] = await _migrate([
        dict(slug="aaaaaaaa", title="T", content="# Plan\n## Build"),
    ])
    try:
        assert await _content(db, pid) == "```mindmap lr\n# Plan\n## Build\n```\n"
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_title_becomes_the_root_heading_when_the_page_relied_on_it():
    db, path, [headings_only, bullets_only] = await _migrate([
        dict(slug="aaaaaaaa", title="Roadmap", content="## Build\n### Test\n## Ship"),
        dict(slug="bbbbbbbb", title="Team", content="- Alice\n  - Frontend\n- Bob", layout="rl"),
    ])
    try:
        assert await _content(db, headings_only) == (
            "```mindmap lr\n# Roadmap\n\n## Build\n### Test\n## Ship\n```\n"
        )
        assert await _content(db, bullets_only) == (
            "```mindmap rl\n# Team\n\n- Alice\n  - Frontend\n- Bob\n```\n"
        )
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_several_top_level_headings_move_one_level_down_under_the_title():
    db, path, [pid] = await _migrate([
        dict(
            slug="aaaaaaaa",
            title="Areas",
            content="# Frontend\n## Editor\n# Backend\n\nAPI\n===\n",
        ),
    ])
    try:
        assert await _content(db, pid) == (
            "```mindmap lr\n# Areas\n\n## Frontend\n### Editor\n## Backend\n\n## API\n```\n"
        )
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_fence_outgrows_backticks_already_in_the_page():
    db, path, [pid] = await _migrate([
        dict(slug="aaaaaaaa", title="T", content="# Root\n## A\n\n```js\nx\n```\n"),
    ])
    try:
        assert await _content(db, pid) == "````mindmap lr\n# Root\n## A\n\n```js\nx\n```\n````\n"
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_history_and_trashed_pages_are_converted_but_documents_are_not():
    db, path = await _open_db()
    try:
        live = await _page(db, "aaaaaaaa", "Old map name", "## Old branch")
        await db.execute(
            "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, ?, ?, 2)",
            (live, "Map", "## New branch"),
        )
        await db.execute(
            "UPDATE pages SET title = 'Map', content_md = '## New branch', version = 2 WHERE id = ?",
            (live,),
        )
        trashed = await _page(db, "bbbbbbbb", "Gone", "# Gone\n## A", deleted=True)
        doc = await _page(db, "cccccccc", "Doc", "## Plain article", page_type="document")
        await db.commit()

        assert 19 in await run_migrations(db)

        versions = await db.execute_fetchall(
            "SELECT content_md FROM page_versions WHERE page_id = ? ORDER BY version_num", (live,)
        )
        assert [v["content_md"] for v in versions] == [
            "```mindmap lr\n# Old map name\n\n## Old branch\n```\n",
            "```mindmap lr\n# Map\n\n## New branch\n```\n",
        ]
        assert await _content(db, live) == "```mindmap lr\n# Map\n\n## New branch\n```\n"
        version_rows = await db.execute_fetchall("SELECT version FROM pages WHERE id = ?", (live,))
        assert version_rows[0]["version"] == 2
        assert await _content(db, trashed) == "```mindmap lr\n# Gone\n## A\n```\n"
        assert await _content(db, doc) == "## Plain article"
        doc_versions = await db.execute_fetchall(
            "SELECT content_md FROM page_versions WHERE page_id = ?", (doc,)
        )
        assert [v["content_md"] for v in doc_versions] == ["## Plain article"]
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_page_type_and_layout_columns_are_dropped():
    db, path, _ = await _migrate([dict(slug="aaaaaaaa", title="T", content="# A\n## B")])
    try:
        cols = {r["name"] for r in await db.execute_fetchall("PRAGMA table_info(pages)")}
        assert "page_type" not in cols
        assert "mindmap_layout" not in cols
        indexes = {
            r["name"]
            for r in await db.execute_fetchall(
                "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'pages'"
            )
        }
        assert "idx_pages_type" not in indexes
        assert 19 not in await run_migrations(db)
    finally:
        await _close(db, path)


@pytest.mark.asyncio
async def test_converted_live_pages_are_reindexed_for_search():
    db, path, [pid] = await _migrate([
        dict(slug="aaaaaaaa", title="Zephyrine", content="## Branch"),
    ])
    try:
        rows = await db.execute_fetchall(
            "SELECT content_segmented FROM search_index WHERE page_id = ?", (str(pid),)
        )
        assert "mindmap" in rows[0]["content_segmented"]
    finally:
        await _close(db, path)


_EN_PAGE_TYPES = (
    "## Page Types\n\n"
    "Beyond plain Markdown document pages, JustWiki supports other page types:\n\n"
    "- **Mindmap** — renders Markdown headings or bullet lists into a left-to-right mindmap "
    "on the fly; readers can switch color palettes\n\n"
    "When creating a page, toggle **📄 Document / 🧠 Mindmap** at the top. "
    "Example: [[1a2b3c4d|JustWiki Feature Mindmap]]"
)
_ZH_PAGE_TYPES = (
    "## 頁面類型\n\n"
    "除了一般的 Markdown 文件頁面，JustWiki 也支援其他頁面類型：\n\n"
    "- **Mindmap（心智圖）** — 把 Markdown 標題或項目清單即時渲染成左右分支的心智圖，"
    "讀者可以切換不同配色方案\n\n"
    "建立頁面時從上方的 **📄 Document / 🧠 Mindmap** 切換即可。"
    "範例：[[5e6f7a8b|JustWiki 功能心智圖]]"
)


def _welcome(section):
    return f"Intro.\n\n---\n\n{section}\n\n---\n\n## Templates\n\nMore.\n"


@pytest.mark.asyncio
async def test_seeded_page_types_section_is_rewritten_as_a_versioned_edit():
    db, path, [en, zh, edited] = await _migrate([
        dict(slug="aaaaaaaa", title="Welcome", content=_welcome(_EN_PAGE_TYPES), page_type="document"),
        dict(slug="bbbbbbbb", title="歡迎", content=_welcome(_ZH_PAGE_TYPES), page_type="document"),
        dict(
            slug="cccccccc", title="Mine", page_type="document",
            content=_welcome(_EN_PAGE_TYPES + "\n- our own note"),
        ),
    ])
    try:
        assert await _content(db, en) == _welcome(
            "## Mindmaps\n\nType `/mindmap` in the editor to drop a mindmap into any page: "
            "write headings or bullets, pick a layout, and it is drawn right inside the article. "
            "Click it in the editor to change it. Example: [[1a2b3c4d|JustWiki Feature Mindmap]]"
        )
        assert await _content(db, zh) == _welcome(
            "## 心智圖\n\n在編輯器打 `/mindmap` 就能在任何頁面放進心智圖：用標題或清單寫內容、"
            "選好版面，圖會直接畫在文章裡；在編輯器點圖即可修改。"
            "範例：[[5e6f7a8b|JustWiki 功能心智圖]]"
        )
        assert await _content(db, edited) == _welcome(_EN_PAGE_TYPES + "\n- our own note")
        rows = await db.execute_fetchall(
            "SELECT version FROM pages WHERE id = ?", (en,)
        )
        assert rows[0]["version"] == 2
        versions = await db.execute_fetchall(
            "SELECT content_md FROM page_versions WHERE page_id = ? ORDER BY version_num", (en,)
        )
        assert versions[-1]["content_md"] == _welcome(_EN_PAGE_TYPES)
    finally:
        await _close(db, path)


def test_rewritten_sections_match_what_new_wikis_are_seeded_with():
    from app.database import _read_seed
    from app.migrations import _PAGE_TYPES_WELCOME_SECTIONS

    (_, en_new), (_, zh_new) = _PAGE_TYPES_WELCOME_SECTIONS
    assert en_new.format(example="[[welcome-mindmap|JustWiki Feature Mindmap]]") in _read_seed("welcome.md")
    assert zh_new.format(example="[[welcome-mindmap-zh|JustWiki 功能心智圖]]") in _read_seed("welcome-zh.md")
