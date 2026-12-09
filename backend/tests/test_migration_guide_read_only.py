"""Upgrading to the read-only guide: guide pages nobody edited stay guide pages,
edited ones become the team's own pages."""
import hashlib
import json

from app.guide import GUIDE_DIR, GUIDE_PAGES, GUIDE_PAGES_KEY, render_guide_page, update_guide
from app.migrations import MIGRATIONS, run_migrations
from tests.test_guide_update import children, page, record, save_record, seeded_db, write_as_older_guide

VERSION = next(v for v, name, _ in MIGRATIONS if name == "guide_read_only")
LEGACY_TITLES = json.loads((GUIDE_DIR / "legacy-titles.json").read_text(encoding="utf-8"))


def old_hash(title, content):
    return hashlib.sha256(f"{title}\n{content}".encode()).hexdigest()


async def edit(db, slug, content):
    """Someone's edit, as the page API made it: the content and a new version."""
    p = await page(db, slug)
    await db.execute(
        "UPDATE pages SET content_md = ?, version = ? WHERE id = ?", (content, p["version"] + 1, p["id"])
    )
    await db.execute(
        "INSERT INTO page_versions (page_id, title, content_md, version_num) VALUES (?, ?, ?, ?)",
        (p["id"], p["title"], content, p["version"] + 1),
    )


async def rewind(db):
    """Back to a database from before the guide was read-only."""
    await db.execute("ALTER TABLE pages DROP COLUMN is_guide")
    await db.execute("DELETE FROM schema_migrations WHERE version = ?", (VERSION,))


async def is_guide(db, slug):
    return (await page(db, slug))["is_guide"] == 1


async def test_edited_guide_pages_become_the_team_s_own(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = await record(db)
        old_record = {}
        for lang, pages in rec.items():
            old_record[lang] = {}
            for name, e in pages.items():
                p = await page(db, e["slug"])
                old_record[lang][name] = {"slug": e["slug"], "hash": old_hash(p["title"], p["content_md"])}
        en = {name: e["slug"] for name, e in rec["en"].items()}
        await rewind(db)
        await save_record(db, old_record)
        await edit(db, en["links"], "Our own notes.\n")
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE slug = ?", (en["mcp"],))

        assert VERSION in await run_migrations(db)

        assert not await is_guide(db, en["links"])
        assert await is_guide(db, en["editor"])
        # In the trash and unedited: a guide page again once restored.
        assert await is_guide(db, en["mcp"])
        assert await record(db) == rec
        assert await update_guide(db) == 0
        assert (await page(db, en["links"]))["content_md"] == "Our own notes.\n"


async def test_a_guide_from_before_the_record_is_found_by_title(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        zh = {name: e["slug"] for name, e in (await record(db))["zh-TW"].items()}
        root = zh["index"]
        # A 1.3 guide: no record, no tour or typesetting pages, the old root.
        await rewind(db)
        await db.execute("DELETE FROM site_settings WHERE key = ?", (GUIDE_PAGES_KEY,))
        await db.execute("DELETE FROM pages WHERE slug IN (?, ?)", (zh["tour"], zh["typesetting"]))
        await write_as_older_guide(db, root, "JustWiki 導覽", "舊的首頁 [[" + zh["editor"] + "|編輯器]]\n")
        await edit(db, zh["mcp"], "我們自己的 MCP 筆記\n")

        await run_migrations(db)

        found = (await record(db))["zh-TW"]
        assert found["index"] == {"slug": root}
        assert {n: found[n]["slug"] for n in LEGACY_TITLES["zh-TW"]} == {n: zh[n] for n in LEGACY_TITLES["zh-TW"]}
        assert await is_guide(db, root)
        assert not await is_guide(db, zh["mcp"])

        await update_guide(db)

        live = {n: e["slug"] for n, e in (await record(db))["zh-TW"].items()}
        root_page = await page(db, root)
        assert (root_page["title"], root_page["content_md"]) == render_guide_page("zh-TW", "index", live)
        assert await children(db, root) == [live[n] for n, p in GUIDE_PAGES if p == "index"]
        assert (await page(db, zh["mcp"]))["content_md"] == "我們自己的 MCP 筆記\n"


def test_legacy_titles_name_guide_pages():
    names = {name for name, _ in GUIDE_PAGES}
    for titles in LEGACY_TITLES.values():
        assert set(titles) <= names - {"index"}
