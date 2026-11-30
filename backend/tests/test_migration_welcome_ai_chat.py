import os
import tempfile

import aiosqlite
import pytest

from app.database import SCHEMA_SQL
from app.migrations import (
    _AI_CHAT_WELCOME_SECTIONS,
    _m018_welcome_ai_chat_to_mcp,
    run_migrations,
)

(EN_OLD, EN_NEW), (ZH_OLD, ZH_NEW), (MM_EN_OLD, MM_EN_NEW), (MM_ZH_OLD, MM_ZH_NEW) = (
    _AI_CHAT_WELCOME_SECTIONS
)


def _doc(section: str) -> str:
    # The welcome pages put each section between `---` rules.
    return f"# Welcome\n\nIntro.\n\n---\n\n{section}\n\n---\n\n## Export\n\nMore.\n"


async def _open_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    db = await aiosqlite.connect(path)
    db.row_factory = aiosqlite.Row
    for statement in SCHEMA_SQL.split(";"):
        if statement.strip():
            await db.execute(statement)
    return db, path


async def _page(db, slug: str, content: str) -> int:
    cur = await db.execute(
        "INSERT INTO pages (slug, title, content_md) VALUES (?, ?, ?)",
        (slug, slug, content),
    )
    await db.execute(
        "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, ?, ?, 1)",
        (cur.lastrowid, slug, content),
    )
    return cur.lastrowid


async def _state(db, page_id: int):
    page = (
        await db.execute_fetchall(
            "SELECT content_md, version FROM pages WHERE id = ?", (page_id,)
        )
    )[0]
    versions = await db.execute_fetchall(
        "SELECT version_num, content_md, edited_by FROM page_versions "
        "WHERE page_id = ? ORDER BY version_num",
        (page_id,),
    )
    return page, versions


@pytest.mark.asyncio
async def test_m018_replaces_untouched_sections_as_a_versioned_edit():
    db, path = await _open_db()
    try:
        en = await _page(db, "aaaaaaaa", _doc(EN_OLD))
        zh = await _page(db, "bbbbbbbb", _doc(ZH_OLD))
        # Mindmaps end with the AI branch, followed only by the final newline.
        mm_en = await _page(db, "cccccccc", f"# Map\n\n## Pages\n\n### Tree\n\n{MM_EN_OLD}\n")
        mm_zh = await _page(db, "dddddddd", f"# 心智圖\n\n{MM_ZH_OLD}")
        other = await _page(db, "eeeeeeee", "## AI notes\n\nOur own page about AI.")
        await db.commit()

        assert 18 in await run_migrations(db)

        for page_id, old, new, before in (
            (en, EN_OLD, EN_NEW, _doc(EN_OLD)),
            (zh, ZH_OLD, ZH_NEW, _doc(ZH_OLD)),
            (mm_en, MM_EN_OLD, MM_EN_NEW, f"# Map\n\n## Pages\n\n### Tree\n\n{MM_EN_OLD}\n"),
            (mm_zh, MM_ZH_OLD, MM_ZH_NEW, f"# 心智圖\n\n{MM_ZH_OLD}"),
        ):
            page, versions = await _state(db, page_id)
            assert page["content_md"] == before.replace(old, new)
            assert "AI_ENABLED" not in page["content_md"]
            assert page["version"] == 2
            # The pre-migration content is kept as a revertable snapshot.
            assert [v["version_num"] for v in versions] == [1, 2]
            assert versions[-1]["content_md"] == before
            assert versions[-1]["edited_by"] is None

        page, versions = await _state(db, other)
        assert page["content_md"] == "## AI notes\n\nOur own page about AI."
        assert page["version"] == 1
        assert len(versions) == 1
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_m018_leaves_edited_sections_alone():
    db, path = await _open_db()
    try:
        edited = [
            # Wording changed inside the section.
            _doc(EN_OLD.replace("AI_ENABLED=true", "AI_ENABLED=1")),
            # An extra bullet appended to the section.
            _doc(ZH_OLD + "\n- **我們加的** — 自訂說明"),
            # An extra mindmap node under the branch.
            f"# Map\n\n{MM_EN_OLD}\n### Our own node\n",
            # Text glued onto the heading line.
            f"# 心智圖\n\nintro {MM_ZH_OLD}",
        ]
        ids = [await _page(db, f"page{i:04d}", body) for i, body in enumerate(edited)]
        await db.commit()

        await _m018_welcome_ai_chat_to_mcp(db)

        for page_id, body in zip(ids, edited):
            page, versions = await _state(db, page_id)
            assert page["content_md"] == body
            assert page["version"] == 1
            assert len(versions) == 1
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_m018_is_safe_to_rerun():
    db, path = await _open_db()
    try:
        page_id = await _page(db, "aaaaaaaa", _doc(EN_OLD))
        await db.commit()

        await _m018_welcome_ai_chat_to_mcp(db)
        await _m018_welcome_ai_chat_to_mcp(db)

        page, versions = await _state(db, page_id)
        assert page["content_md"] == _doc(EN_NEW)
        assert page["version"] == 2
        assert len(versions) == 2
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_m018_reindexes_live_pages_only():
    from app.database import _ensure_fts5_index
    from app.services.search import rebuild_search_index

    db, path = await _open_db()
    try:
        await _ensure_fts5_index(db)
        live = await _page(db, "aaaaaaaa", _doc(EN_OLD))
        trashed = await _page(db, "bbbbbbbb", _doc(ZH_OLD))
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", (trashed,))
        await rebuild_search_index(db, live, "aaaaaaaa", _doc(EN_OLD))
        await db.commit()

        await _m018_welcome_ai_chat_to_mcp(db)

        rows = await db.execute_fetchall(
            "SELECT page_id, content_segmented FROM search_index ORDER BY page_id"
        )
        assert [r["page_id"] for r in rows] == [str(live)]
        assert "AI_ENABLED" not in rows[0]["content_segmented"]
        assert "/mcp" in rows[0]["content_segmented"]
        # The trashed page still gets the new text; restoring it re-indexes.
        page, _ = await _state(db, trashed)
        assert page["content_md"] == _doc(ZH_NEW)
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_m018_runs_before_the_search_index_exists():
    db, path = await _open_db()
    try:
        page_id = await _page(db, "aaaaaaaa", _doc(EN_OLD))
        await db.commit()

        await _m018_welcome_ai_chat_to_mcp(db)

        page, _ = await _state(db, page_id)
        assert page["content_md"] == _doc(EN_NEW)
    finally:
        await db.close()
        os.unlink(path)
