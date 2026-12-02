"""Old Wiki.js URLs keep working after an import: they 301 to the new page."""
import re
from pathlib import Path

import pytest

from app.services.page_redirect import RESERVED_SEGMENTS
from tests.test_import import _upload, make_zip, wikijs_file

APP_JSX = Path(__file__).resolve().parents[2] / "frontend" / "src" / "App.jsx"

DUMP = {
    "home.md": wikijs_file("Welcome", "hi"),
    "guide.md": wikijs_file("User Guide", "guide"),
    "guide/setup.md": wikijs_file("Setup", "steps"),
    "zh/home.md": wikijs_file("首頁", "歡迎"),
    "文件/部署.md": wikijs_file("部署", "deploy"),
}


@pytest.fixture
def media_dir(tmp_path, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path))
    return tmp_path


async def _import(admin_client, db, files=DUMP) -> dict[str, str]:
    resp = await _upload(admin_client, make_zip(files))
    assert resp.status_code == 200, resp.text
    # Ordered by id so a later import's page wins for a repeated title.
    rows = await db.execute_fetchall("SELECT title, slug FROM pages ORDER BY id")
    return {r["title"]: r["slug"] for r in rows}


def assert_redirects(resp, slug):
    assert resp.status_code == 301, resp.text
    assert resp.headers["location"] == f"/page/{slug}"


async def test_old_url_redirects_a_reader_to_the_imported_page(admin_client, client, db, media_dir):
    slugs = await _import(admin_client, db)
    assert_redirects(await admin_client.get("/guide/setup"), slugs["Setup"])
    assert_redirects(await admin_client.get("/guide"), slugs["User Guide"])
    assert_redirects(await admin_client.head("/home"), slugs["Welcome"])
    # Signed out, the app answers (and sends the visitor to log in first).
    assert (await client.get("/guide/setup")).status_code != 301


async def test_locale_prefix_trailing_slash_case_and_encoding_still_match(admin_client, client, db, media_dir):
    slugs = await _import(admin_client, db)
    assert_redirects(await admin_client.get("/en/guide/setup"), slugs["Setup"])
    assert_redirects(await admin_client.get("/en"), slugs["Welcome"])
    assert_redirects(await admin_client.get("/zh"), slugs["首頁"])
    assert_redirects(await admin_client.get("/zh/home"), slugs["首頁"])
    assert_redirects(await admin_client.get("/Guide/Setup/"), slugs["Setup"])
    assert_redirects(await admin_client.get("/%E6%96%87%E4%BB%B6/%E9%83%A8%E7%BD%B2"), slugs["部署"])


async def test_unknown_paths_and_other_methods_are_not_redirected(admin_client, client, db, media_dir):
    await _import(admin_client, db)
    assert (await client.get("/guide/nowhere")).status_code == 404
    assert (await client.post("/guide/setup")).status_code != 301


async def test_justwiki_routes_win_over_old_paths(admin_client, client, db, media_dir):
    slugs = await _import(admin_client, db)
    page_id = (await db.execute_fetchall("SELECT id FROM pages WHERE slug = ?", (slugs["Setup"],)))[0]["id"]
    # Rows an older import could not have written, to prove the lookup itself refuses them.
    for old in ("search", "", "page/abc"):
        await db.execute("INSERT OR REPLACE INTO page_redirects (old_path, page_id) VALUES (?, ?)", (old, page_id))
    await db.commit()
    for path in ("/search", "/", "/page/abc"):
        assert (await client.get(path)).status_code != 301, path


async def test_trashed_page_stops_redirecting_and_purge_drops_the_redirect(admin_client, client, db, media_dir):
    slugs = await _import(admin_client, db)
    slug = slugs["Setup"]
    assert (await admin_client.delete(f"/api/pages/{slug}")).status_code in (200, 204)
    assert (await admin_client.get("/guide/setup")).status_code == 404

    assert (await admin_client.post(f"/api/trash/{slug}/restore")).status_code == 200
    assert_redirects(await admin_client.get("/guide/setup"), slug)

    assert (await admin_client.delete(f"/api/pages/{slug}")).status_code in (200, 204)
    assert (await admin_client.delete(f"/api/trash/{slug}")).status_code == 204
    assert await db.execute_fetchall("SELECT 1 FROM page_redirects WHERE old_path = 'guide/setup'") == []


async def test_reimport_points_old_path_at_newest_page(admin_client, client, db, media_dir):
    await _import(admin_client, db)
    newer = await _import(admin_client, db)
    assert_redirects(await admin_client.get("/guide/setup"), newer["Setup"])


def test_reserved_segments_cover_every_frontend_route():
    segments = {p.strip("/").split("/")[0] for p in re.findall(r'path="([^"]+)"', APP_JSX.read_text())}
    assert segments <= RESERVED_SEGMENTS
