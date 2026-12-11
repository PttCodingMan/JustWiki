"""升級路徑：Draw.io 圖表轉成 SVG media，頁面裡的 ::drawio[id] 改成一般圖片。"""
import os
import re
import tempfile
from pathlib import Path

import aiosqlite
import pytest

from app.config import settings
from app.database import SCHEMA_SQL, _ensure_fts5_index
from app.migrations import MIGRATIONS, run_migrations

VERSION = next(v for v, name, _ in MIGRATIONS if name == "drawio_to_media")

# 移除 Draw.io 之前 SCHEMA_SQL 裡的 diagrams 表
_OLD_DIAGRAMS_DDL = """
CREATE TABLE diagrams (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    page_id    INTEGER REFERENCES pages(id) ON DELETE SET NULL,
    name       TEXT NOT NULL,
    xml_data   TEXT NOT NULL,
    svg_cache  TEXT,
    sync_key   TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
"""

SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><text>部署</text></svg>'
IMAGE_RE = re.compile(r"!\[([^\]]*)\]\(/api/media/([0-9a-f]{32}\.svg)\)")


@pytest.fixture
async def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path))
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    conn = await aiosqlite.connect(path)
    conn.row_factory = aiosqlite.Row
    try:
        for statement in SCHEMA_SQL.split(";"):
            if statement.strip():
                await conn.execute(statement)
        await _ensure_fts5_index(conn)
        await run_migrations(conn)
        # 倒回這個 migration 之前的資料庫
        await conn.execute(_OLD_DIAGRAMS_DDL)
        await conn.execute("DELETE FROM schema_migrations WHERE version = ?", (VERSION,))
        await conn.execute(
            "INSERT INTO users (id, username, password_hash, role) VALUES (7, 'alice', 'x', 'editor')"
        )
        await conn.commit()
        yield conn
    finally:
        await conn.close()
        os.remove(path)


async def _diagram(db, name, svg: str | None = SVG, created_by=7):
    cur = await db.execute(
        "INSERT INTO diagrams (name, xml_data, svg_cache, created_by) VALUES (?, '<mxfile/>', ?, ?)",
        (name, svg, created_by),
    )
    return cur.lastrowid


async def _page(db, slug, content, deleted=False):
    cur = await db.execute(
        "INSERT INTO pages (slug, title, content_md, version, deleted_at) VALUES (?, 'T', ?, 3, ?)",
        (slug, content, "2026-11-01" if deleted else None),
    )
    await db.execute(
        "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, 'T', ?, 1)",
        (cur.lastrowid, content),
    )
    return cur.lastrowid


async def _one(db, sql, params=()):
    return (await db.execute_fetchall(sql, params))[0]


async def _migrate(db):
    await db.commit()
    assert await run_migrations(db) == [VERSION]


async def test_referenced_diagram_becomes_svg_image_everywhere_it_was_embedded(db):
    did = await _diagram(db, "部署架構")
    content = f"前言\n\n::drawio[{did}]\n\n中間 ::drawio\\[{did}\\] 結尾\n"
    pid = await _page(db, "aaaaaaaa", content)
    await db.execute(
        "INSERT INTO page_drafts (user_id, page_id, title, content_md) VALUES (7, ?, 'T', ?)", (pid, content)
    )
    await db.execute("INSERT INTO templates (name, content_md) VALUES ('arch', ?)", (content,))

    await _migrate(db)

    page = await _one(db, "SELECT content_md, version FROM pages WHERE id = ?", (pid,))
    images = IMAGE_RE.findall(page["content_md"])
    assert len(images) == 2 and images[0] == images[1]
    alt, filename = images[0]
    assert alt == "部署架構"
    image = f"![部署架構](/api/media/{filename})"
    assert page["content_md"] == f"前言\n\n{image}\n\n中間 {image} 結尾\n"
    # 改寫的是同一份內容，不另外產生新版本
    assert page["version"] == 3
    for sql in (
        "SELECT content_md FROM page_versions WHERE page_id = ?",
        "SELECT content_md FROM page_drafts WHERE page_id = ?",
    ):
        assert (await _one(db, sql, (pid,)))["content_md"] == page["content_md"]
    assert (await _one(db, "SELECT content_md FROM templates WHERE name = 'arch'"))["content_md"] == page["content_md"]

    media = await _one(db, "SELECT * FROM media WHERE filename = ?", (filename,))
    assert media["mime_type"] == "image/svg+xml"
    assert media["original_name"] == "部署架構.svg"
    assert media["uploaded_by"] == 7
    assert Path(media["filepath"]) == Path(settings.MEDIA_DIR) / filename
    assert Path(media["filepath"]).read_text(encoding="utf-8") == SVG
    assert media["size_bytes"] == len(SVG.encode())
    assert await _one(
        db, "SELECT 1 FROM media_references WHERE page_id = ? AND media_id = ?", (pid, media["id"])
    )
    indexed = await _one(db, "SELECT content_segmented FROM search_index WHERE page_id = ?", (str(pid),))
    assert "drawio" not in indexed["content_segmented"]


async def test_diagram_used_by_several_pages_becomes_one_media_file(db):
    did = await _diagram(db, "共用")
    live = await _page(db, "aaaaaaaa", f"::drawio[{did}]")
    trashed = await _page(db, "bbbbbbbb", f"::drawio[{did}]", deleted=True)

    await _migrate(db)

    (alt, filename), = IMAGE_RE.findall((await _one(db, "SELECT content_md FROM pages WHERE id = ?", (live,)))["content_md"])
    assert IMAGE_RE.findall((await _one(db, "SELECT content_md FROM pages WHERE id = ?", (trashed,)))["content_md"]) == [(alt, filename)]
    assert (await _one(db, "SELECT COUNT(*) AS n FROM media"))["n"] == 1
    refs = await db.execute_fetchall("SELECT page_id FROM media_references")
    assert {r["page_id"] for r in refs} == {live, trashed}


async def test_diagram_without_svg_becomes_a_placeholder_image(db):
    did = await _diagram(db, "API 建的圖", svg=None)
    pid = await _page(db, "aaaaaaaa", f"::drawio[{did}]")

    await _migrate(db)

    (alt, filename), = IMAGE_RE.findall((await _one(db, "SELECT content_md FROM pages WHERE id = ?", (pid,)))["content_md"])
    assert alt == "API 建的圖"
    svg = (Path(settings.MEDIA_DIR) / filename).read_text(encoding="utf-8")
    assert svg.startswith("<svg") and 'xmlns="http://www.w3.org/2000/svg"' in svg
    assert "API 建的圖" in svg


async def test_svg_without_namespace_gets_one_so_it_renders_as_an_image_file(db):
    did = await _diagram(db, "D", svg='<svg width="10" height="10"><rect/></svg>')
    pid = await _page(db, "aaaaaaaa", f"::drawio[{did}]")

    await _migrate(db)

    (_, filename), = IMAGE_RE.findall((await _one(db, "SELECT content_md FROM pages WHERE id = ?", (pid,)))["content_md"])
    svg = (Path(settings.MEDIA_DIR) / filename).read_text(encoding="utf-8")
    assert svg == '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect/></svg>'


async def test_alt_text_cannot_break_out_of_the_image_markup(db):
    did = await _diagram(db, "a]b\n(c)")
    pid = await _page(db, "aaaaaaaa", f"::drawio[{did}]")

    await _migrate(db)

    content = (await _one(db, "SELECT content_md FROM pages WHERE id = ?", (pid,)))["content_md"]
    (alt, _), = IMAGE_RE.findall(content)
    assert alt == "ab (c)"


async def test_unreferenced_diagram_is_kept_as_unused_media(db):
    await _diagram(db, "孤兒")
    await _diagram(db, "孤兒沒有預覽", svg=None)

    await _migrate(db)

    rows = await db.execute_fetchall("SELECT id, original_name FROM media")
    assert [r["original_name"] for r in rows] == ["孤兒.svg"]
    assert not await db.execute_fetchall("SELECT 1 FROM media_references")


async def test_reference_to_a_missing_diagram_is_left_as_written(db):
    pid = await _page(db, "aaaaaaaa", "::drawio[99]")

    await _migrate(db)

    assert (await _one(db, "SELECT content_md FROM pages WHERE id = ?", (pid,)))["content_md"] == "::drawio[99]"


async def test_diagrams_table_is_dropped_and_rerun_is_a_no_op(db):
    await _diagram(db, "D")

    await _migrate(db)

    assert not await db.execute_fetchall("SELECT 1 FROM sqlite_master WHERE name = 'diagrams'")
    await db.execute("DELETE FROM schema_migrations WHERE version = ?", (VERSION,))
    await _migrate(db)
    assert (await _one(db, "SELECT COUNT(*) AS n FROM media"))["n"] == 1
