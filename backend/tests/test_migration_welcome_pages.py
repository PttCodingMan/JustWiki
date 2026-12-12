"""Upgrading from the read-only built-in guide: its pages become ordinary pages and
each language's guide root becomes that language's welcome letter."""
import json
import sqlite3

from app.migrations import MIGRATIONS
from tests.test_welcome import _rows, _started, empty_wiki  # noqa: F401  (fixture)

VERSION = next(v for v, name, _ in MIGRATIONS if name == "welcome_pages")


async def test_guide_pages_become_ordinary_editable_pages(empty_wiki):
    async with _started(empty_wiki) as client:
        homes = (await client.get("/api/settings")).json()["welcome_page_slugs"]
        root = (await client.get(f"/api/pages/{homes['en']}")).json()
        child = (await client.post(
            "/api/pages", json={"title": "Child", "content_md": "child text", "parent_id": root["id"]}
        )).json()
        assert child["parent_id"] == root["id"]
        await client.post(f"/api/pages/{child['slug']}/comments", json={"content": "a comment"})
        await client.post(f"/api/pages/{child['slug']}/tags", json={"name": "docs"})

    # 回到升級前：導覽頁標成唯讀，紀錄寫在 guide_* 設定，還沒有 welcome_page_slugs
    before = _rows(empty_wiki, "SELECT slug, title, content_md, version, parent_id, sort_order FROM pages")
    versions = _rows(empty_wiki, "SELECT page_id, version_num, content_md FROM page_versions")
    with sqlite3.connect(empty_wiki / "just-wiki.db") as conn:
        conn.execute("ALTER TABLE pages ADD COLUMN is_guide INTEGER NOT NULL DEFAULT 0")
        conn.execute("UPDATE pages SET is_guide = 1")
        conn.execute("DELETE FROM site_settings WHERE key = 'welcome_page_slugs'")
        conn.execute(
            "INSERT INTO site_settings (key, value) VALUES ('guide_home_slugs', ?)", (json.dumps(homes),)
        )
        conn.execute(
            "INSERT INTO site_settings (key, value) VALUES ('guide_pages', ?)",
            (json.dumps({"en": {"index": {"slug": homes["en"]}}}),),
        )
        conn.execute("DELETE FROM schema_migrations WHERE version = ?", (VERSION,))

    async with _started(empty_wiki) as client:
        assert (await client.get("/api/settings")).json()["welcome_page_slugs"] == homes
        for slug in (homes["en"], child["slug"]):
            page = (await client.get(f"/api/pages/{slug}")).json()
            res = await client.put(
                f"/api/pages/{slug}",
                json={"content_md": "Our own words.\n", "base_version": page["version"]},
            )
            assert res.status_code == 200, res.text
            assert res.json()["version"] == page["version"] + 1
        assert (await client.get(f"/api/pages/{child['slug']}/comments")).json()["comments"][0]["content"] == "a comment"
        assert [t["name"] for t in (await client.get(f"/api/pages/{child['slug']}/tags")).json()] == ["docs"]

    columns = {r["name"] for r in _rows(empty_wiki, "PRAGMA table_info(pages)")}
    assert "is_guide" not in columns
    keys = {r["key"] for r in _rows(empty_wiki, "SELECT key FROM site_settings")}
    assert not keys & {"guide_home_slugs", "guide_pages"}
    assert json.loads(_rows(empty_wiki, "SELECT value FROM site_settings WHERE key = 'welcome_page_slugs'")[0]["value"]) == homes

    # 搬移、順序和歷史都沒動（兩頁被上面的編輯各多一個版本）
    after = {p["slug"]: p for p in _rows(empty_wiki, "SELECT slug, title, parent_id, sort_order FROM pages")}
    for old in before:
        assert (after[old["slug"]]["title"], after[old["slug"]]["parent_id"], after[old["slug"]]["sort_order"]) == (
            old["title"], old["parent_id"], old["sort_order"]
        )
    kept = {(v["page_id"], v["version_num"]): v["content_md"] for v in _rows(
        empty_wiki, "SELECT page_id, version_num, content_md FROM page_versions"
    )}
    for v in versions:
        assert kept[(v["page_id"], v["version_num"])] == v["content_md"]
