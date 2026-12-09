"""Upgrading brings the guide pages nobody has edited up to this release's guide."""
import json
from contextlib import asynccontextmanager

import pytest

from app import database
from app.config import settings
from app.database import ConnectionPool, boot_db_context, init_db, seed_welcome_page
from app.guide import (
    GUIDE_PAGES,
    GUIDE_PAGES_KEY,
    LEGACY_GUIDE_TITLES,
    guide_page_hash,
    render_guide_page,
    update_guide,
)


@asynccontextmanager
async def seeded_db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path / "media"))
    pool = ConnectionPool(str(tmp_path / "wiki.db"))
    monkeypatch.setattr(database, "_pool", pool)
    try:
        async with boot_db_context() as db:
            await init_db()
            await seed_welcome_page(db)
            yield db
    finally:
        await pool.close()


async def record(db):
    rows = await db.execute_fetchall("SELECT value FROM site_settings WHERE key = ?", (GUIDE_PAGES_KEY,))
    return json.loads(rows[0]["value"])


async def save_record(db, value):
    await db.execute(
        "UPDATE site_settings SET value = ? WHERE key = ?", (json.dumps(value), GUIDE_PAGES_KEY)
    )


async def page(db, slug):
    rows = await db.execute_fetchall("SELECT * FROM pages WHERE slug = ?", (slug,))
    return dict(rows[0]) if rows else None


async def versions(db, slug):
    return [dict(r) for r in await db.execute_fetchall(
        """SELECT v.version_num, v.title, v.content_md FROM page_versions v
           JOIN pages p ON p.id = v.page_id WHERE p.slug = ? ORDER BY v.version_num""",
        (slug,),
    )]


async def write_as_older_guide(db, slug, title, content):
    """The page as an older release's guide left it: one version, nobody's edit."""
    await db.execute(
        "UPDATE pages SET title = ?, content_md = ?, version = 1 WHERE slug = ?", (title, content, slug)
    )
    await db.execute(
        """UPDATE page_versions SET title = ?, content_md = ?
           WHERE page_id = (SELECT id FROM pages WHERE slug = ?)""",
        (title, content, slug),
    )


async def edit(db, slug, content):
    """Someone's edit, as the page API makes it: the content and a new version."""
    p = await page(db, slug)
    await db.execute(
        "UPDATE pages SET content_md = ?, version = ? WHERE id = ?", (content, p["version"] + 1, p["id"])
    )
    await db.execute(
        "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, ?, ?, ?)",
        (p["id"], p["title"], content, p["version"] + 1),
    )


async def children(db, slug):
    return [r["slug"] for r in await db.execute_fetchall(
        """SELECT slug FROM pages WHERE deleted_at IS NULL
           AND parent_id = (SELECT id FROM pages WHERE slug = ?) ORDER BY sort_order, id""",
        (slug,),
    )]


async def test_a_fresh_guide_is_already_up_to_date(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        before = await record(db)
        assert set(before["en"]) == {name for name, _ in GUIDE_PAGES}
        assert await update_guide(db) == 0
        assert await record(db) == before


async def test_updates_pages_nobody_edited_and_keeps_edited_ones(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = await record(db)
        untouched, edited = rec["en"]["editor"]["slug"], rec["en"]["links"]["slug"]
        current = await page(db, untouched)
        # An older release wrote other words on both; someone then edited one of them.
        for name, slug in (("editor", untouched), ("links", edited)):
            await write_as_older_guide(db, slug, "Old title", "Old words.\n")
            rec["en"][name]["hash"] = guide_page_hash("Old title", "Old words.\n")
        await save_record(db, rec)
        await edit(db, edited, "Our own notes.\n")

        assert await update_guide(db) == 1

        updated = await page(db, untouched)
        assert (updated["title"], updated["content_md"]) == (current["title"], current["content_md"])
        assert updated["version"] == 2
        assert [v["content_md"] for v in await versions(db, untouched)] == ["Old words.\n", current["content_md"]]
        assert (await page(db, edited))["content_md"] == "Our own notes.\n"
        # Updated once, the page is up to date until the guide changes again.
        assert await update_guide(db) == 0


async def test_a_guide_from_before_the_record_is_found_by_title(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = (await record(db))["zh-TW"]
        slugs = {name: e["slug"] for name, e in rec.items()}
        root = slugs["index"]
        # A 1.3 guide: no record, no tour or typesetting pages, the old root.
        await db.execute("DELETE FROM site_settings WHERE key = ?", (GUIDE_PAGES_KEY,))
        await db.execute("DELETE FROM pages WHERE slug IN (?, ?)", (slugs["tour"], slugs["typesetting"]))
        await write_as_older_guide(db, root, "JustWiki 導覽", "舊的首頁 [[" + slugs["editor"] + "|編輯器]]\n")
        await edit(db, slugs["mcp"], "我們自己的 MCP 筆記\n")
        mcp_before = await page(db, slugs["mcp"])

        await update_guide(db)

        new = (await record(db))["zh-TW"]
        assert new["index"]["slug"] == root
        assert {n: new[n]["slug"] for n in LEGACY_GUIDE_TITLES["zh-TW"]} == {
            n: slugs[n] for n in LEGACY_GUIDE_TITLES["zh-TW"]
        }
        live = {n: e["slug"] for n, e in new.items()}
        root_page = await page(db, root)
        assert (root_page["title"], root_page["content_md"]) == render_guide_page("zh-TW", "index", live)
        # The pages this guide adds sit where the guide puts them.
        tour, typesetting = new["tour"]["slug"], new["typesetting"]["slug"]
        assert (await page(db, tour))["title"] == render_guide_page("zh-TW", "tour", live)[0]
        order = await children(db, root)
        guide_order = [live[n] for n, p in GUIDE_PAGES if p == "index"]
        assert order == guide_order
        assert typesetting in order
        # Someone's edit stays.
        assert (await page(db, slugs["mcp"]))["content_md"] == mcp_before["content_md"]
        # Every link from the root resolves.
        links = await db.execute_fetchall(
            "SELECT 1 FROM backlinks WHERE source_page_id = (SELECT id FROM pages WHERE slug = ?)", (root,)
        )
        assert links


async def test_leaves_out_pages_a_team_deleted(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = await record(db)
        en = {name: e["slug"] for name, e in rec["en"].items()}
        # The team purged the typesetting page and put the editor page in the trash.
        await db.execute("DELETE FROM pages WHERE slug = ?", (en["typesetting"],))
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE slug = ?", (en["editor"],))
        for name in ("index", "editor"):
            await write_as_older_guide(db, en[name], "Old", "Old.\n")
            rec["en"][name]["hash"] = guide_page_hash("Old", "Old.\n")
        await save_record(db, rec)

        await update_guide(db)

        assert await page(db, en["typesetting"]) is None
        assert (await record(db))["en"]["typesetting"]["slug"] == en["typesetting"]
        assert (await page(db, en["editor"]))["content_md"] == "Old.\n"
        index = (await page(db, en["index"]))["content_md"]
        # The purged page's link is now its text; the trashed page keeps its link.
        assert en["typesetting"] not in index
        assert "Typesetting & Sidenotes" in index
        assert f"[[{en['editor']}|" in index


async def test_does_nothing_once_a_team_deleted_the_whole_guide(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP")
        assert await update_guide(db) == 0


@pytest.mark.parametrize("lang", list(LEGACY_GUIDE_TITLES))
def test_legacy_titles_name_guide_pages(lang):
    names = {name for name, _ in GUIDE_PAGES}
    assert set(LEGACY_GUIDE_TITLES[lang]) <= names - {"index"}
