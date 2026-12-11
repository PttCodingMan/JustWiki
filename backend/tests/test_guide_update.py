"""Every start brings the guide pages still in the wiki up to this release's guide."""
import json
from contextlib import asynccontextmanager

from app import database
from app.config import settings
from app.database import ConnectionPool, boot_db_context, init_db, seed_welcome_page
from app.guide import (
    GUIDE_LANGUAGES,
    GUIDE_PAGES,
    GUIDE_PAGES_KEY,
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
        """SELECT v.* FROM page_versions v JOIN pages p ON p.id = v.page_id
           WHERE p.slug = ? ORDER BY v.version_num""",
        (slug,),
    )]


async def write_as_older_guide(db, slug, title, content):
    """The page as an older release's guide left it."""
    await db.execute(
        "UPDATE pages SET title = ?, content_md = ? WHERE slug = ?", (title, content, slug)
    )
    await db.execute(
        """UPDATE page_versions SET title = ?, content_md = ?
           WHERE page_id = (SELECT id FROM pages WHERE slug = ?)""",
        (title, content, slug),
    )


async def children(db, slug):
    return [r["slug"] for r in await db.execute_fetchall(
        """SELECT slug FROM pages WHERE deleted_at IS NULL
           AND parent_id = (SELECT id FROM pages WHERE slug = ?) ORDER BY sort_order, id""",
        (slug,),
    )]


async def test_a_fresh_guide_is_read_only_and_already_up_to_date(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        before = await record(db)
        assert set(before["en"]) == {name for name, _ in GUIDE_PAGES}
        rows = await db.execute_fetchall("SELECT COUNT(*) AS n FROM pages WHERE is_guide = 1")
        assert rows[0]["n"] == len(GUIDE_PAGES) * len(GUIDE_LANGUAGES)
        assert await update_guide(db) == 0
        assert await record(db) == before


async def test_rewrites_guide_pages_wherever_they_were_moved(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        slug = (await record(db))["en"]["editor"]["slug"]
        current = await page(db, slug)
        team = await db.execute(
            "INSERT INTO pages (slug, title, content_md) VALUES ('teamRoot', 'Team handbook', '')"
        )
        await db.execute("UPDATE pages SET parent_id = ? WHERE slug = ?", (team.lastrowid, slug))
        await write_as_older_guide(db, slug, "Old title", "Old words.\n")

        assert await update_guide(db) == 1

        updated = await page(db, slug)
        assert (updated["title"], updated["content_md"]) == (current["title"], current["content_md"])
        assert updated["version"] == 2
        assert updated["parent_id"] == team.lastrowid
        assert [v["content_md"] for v in await versions(db, slug)] == ["Old words.\n", current["content_md"]]
        # Written once, the page is up to date until the guide changes again.
        assert await update_guide(db) == 0


async def test_leaves_pages_that_became_the_team_s_own_alone(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = await record(db)
        own = rec["en"]["links"]["slug"]
        await db.execute(
            "UPDATE pages SET is_guide = 0, content_md = 'Our own notes.\n' WHERE slug = ?", (own,)
        )

        assert await update_guide(db) == 0

        assert (await page(db, own))["content_md"] == "Our own notes.\n"
        # The guide still links to it.
        slugs = {name: e["slug"] for name, e in rec["en"].items()}
        quick_start = await page(db, slugs["quick-start"])
        assert quick_start["content_md"] == render_guide_page("en", "quick-start", slugs)[1]
        assert f"[[{own}|" in quick_start["content_md"]


async def test_leaves_out_pages_a_team_deleted(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        en = {name: e["slug"] for name, e in (await record(db))["en"].items()}
        # The team purged the links page and put the editor page in the trash.
        await db.execute("DELETE FROM pages WHERE slug = ?", (en["links"],))
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE slug = ?", (en["editor"],))
        for name in ("quick-start", "editor"):
            await write_as_older_guide(db, en[name], "Old", "Old.\n")

        await update_guide(db)

        assert await page(db, en["links"]) is None
        assert (await record(db))["en"]["links"]["slug"] == en["links"]
        assert (await page(db, en["editor"]))["content_md"] == "Old.\n"
        quick_start = (await page(db, en["quick-start"]))["content_md"]
        # The purged page's link is now its text; the trashed page keeps its link.
        assert en["links"] not in quick_start
        assert "Links & Embeds" in quick_start
        assert f"[[{en['editor']}|" in quick_start


async def test_a_guide_page_restored_from_the_trash_is_rewritten_on_the_next_start(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        slug = (await record(db))["en"]["editor"]["slug"]
        current = await page(db, slug)
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE slug = ?", (slug,))
        await write_as_older_guide(db, slug, "Old", "Old.\n")
        assert await update_guide(db) == 0

        await db.execute("UPDATE pages SET deleted_at = NULL WHERE slug = ?", (slug,))

        assert await update_guide(db) == 1
        assert (await page(db, slug))["content_md"] == current["content_md"]


async def test_adds_the_pages_a_newer_guide_has(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        rec = await record(db)
        zh = rec["zh-TW"]
        root = zh["index"]["slug"]
        # A wiki given an older guide, without the tour and typesetting pages.
        await db.execute("DELETE FROM pages WHERE slug IN (?, ?)", (zh["tour"]["slug"], zh["typesetting"]["slug"]))
        del zh["tour"], zh["typesetting"]
        await save_record(db, rec)

        await update_guide(db)

        new = (await record(db))["zh-TW"]
        live = {n: e["slug"] for n, e in new.items()}
        for name in ("tour", "typesetting"):
            added = await page(db, live[name])
            assert (added["title"], added["content_md"]) == render_guide_page("zh-TW", name, live)
            assert added["is_guide"] == 1
        assert await children(db, root) == [live[n] for n, p in GUIDE_PAGES if p == "index"]


async def test_does_nothing_once_a_team_deleted_the_whole_guide(tmp_path, monkeypatch):
    async with seeded_db(tmp_path, monkeypatch) as db:
        await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP")
        assert await update_guide(db) == 0
