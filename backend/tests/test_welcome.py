"""A new wiki starts with one letter per UI language, as ordinary editable pages.

The tests boot the app through the real startup path on an empty database.
"""
import contextlib
import json
import sqlite3

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app import main
from app.config import settings
from app.database import close_db
from app.main import app
from app.services.acl import invalidate_readable_cache
from app.welcome import WELCOME_LANGUAGES, WELCOME_MEDIA_DIR, read_welcome_page

ADMIN_PASSWORD = "welcome-admin-password"


@pytest.fixture
async def empty_wiki(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    await close_db()
    invalidate_readable_cache()
    monkeypatch.setattr(settings, "DB_PATH", str(data / "just-wiki.db"))
    monkeypatch.setattr(settings, "MEDIA_DIR", str(data / "media"))
    monkeypatch.setattr(settings, "DATA_DIR", str(data))
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", False)
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "")
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr("w" * 48))
    monkeypatch.setattr(settings, "ADMIN_USER", "admin")
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr(ADMIN_PASSWORD))
    yield data
    await close_db()


@contextlib.asynccontextmanager
async def _started(data):
    async with main.lifespan(app):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test",
            headers={"Origin": "http://localhost:5173"},  # CSRF check on cookie auth
        ) as client:
            res = await client.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD})
            assert res.status_code == 200, res.text
            yield client


def _rows(data, sql):
    with sqlite3.connect(data / "just-wiki.db") as conn:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute(sql)]


async def test_a_new_wiki_gets_one_ordinary_letter_per_language(empty_wiki):
    async with _started(empty_wiki) as client:
        settings_res = (await client.get("/api/settings")).json()

    pages = _rows(empty_wiki, "SELECT * FROM pages ORDER BY sort_order, id")
    assert [p["title"] for p in pages] == [read_welcome_page(lang)[0] for lang in WELCOME_LANGUAGES]
    assert all(p["parent_id"] is None and p["version"] == 1 for p in pages)
    assert [p["content_md"] for p in pages] == [read_welcome_page(lang)[1] for lang in WELCOME_LANGUAGES]
    assert settings_res["welcome_page_slugs"] == {
        lang: p["slug"] for lang, p in zip(WELCOME_LANGUAGES, pages)
    }
    assert "guide_home_slugs" not in settings_res
    assert "is_guide" not in pages[0]

    ids = {p["id"] for p in pages}
    assert {v["page_id"] for v in _rows(empty_wiki, "SELECT page_id FROM page_versions")} == ids
    assert {int(r["page_id"]) for r in _rows(empty_wiki, "SELECT page_id FROM search_index")} == ids

    for photo in WELCOME_MEDIA_DIR.glob("*.jpg"):
        assert (empty_wiki / "media" / photo.name).read_bytes() == photo.read_bytes()
        assert len(_rows(empty_wiki, f"SELECT 1 FROM media WHERE filename = '{photo.name}'")) == 1
    assert _rows(empty_wiki, "SELECT 1 FROM media_references")


async def test_a_letter_can_be_edited_and_a_restart_leaves_it_alone(empty_wiki):
    async with _started(empty_wiki) as client:
        slug = (await client.get("/api/settings")).json()["welcome_page_slugs"]["en"]
        page = (await client.get(f"/api/pages/{slug}")).json()
        res = await client.put(
            f"/api/pages/{slug}", json={"content_md": "Our own letter.\n", "base_version": page["version"]}
        )
        assert res.status_code == 200, res.text
        assert res.json()["version"] == 2

    async with _started(empty_wiki) as client:
        pages = _rows(empty_wiki, "SELECT slug, content_md, version FROM pages ORDER BY id")
        assert len(pages) == len(WELCOME_LANGUAGES)
        letter = next(p for p in pages if p["slug"] == slug)
        assert (letter["content_md"], letter["version"]) == ("Our own letter.\n", 2)
        assert len(_rows(empty_wiki, "SELECT 1 FROM page_versions")) == len(WELCOME_LANGUAGES) + 1
        assert (await client.get("/api/settings")).json()["welcome_page_slugs"]["en"] == slug


async def test_only_letters_still_in_the_wiki_are_listed(empty_wiki):
    async with _started(empty_wiki) as client:
        slugs = (await client.get("/api/settings")).json()["welcome_page_slugs"]
        assert (await client.delete(f"/api/pages/{slugs['ja']}")).status_code == 200
        listed = (await client.get("/api/settings")).json()["welcome_page_slugs"]
    assert listed == {lang: slug for lang, slug in slugs.items() if lang != "ja"}


async def test_letter_slugs_cannot_be_set_through_the_api(empty_wiki):
    async with _started(empty_wiki) as client:
        before = (await client.get("/api/settings")).json()["welcome_page_slugs"]
        res = await client.put("/api/settings", json={"welcome_page_slugs": {"en": "x"}})
        assert res.json()["welcome_page_slugs"] == before
    stored = _rows(empty_wiki, "SELECT value FROM site_settings WHERE key = 'welcome_page_slugs'")
    assert json.loads(stored[0]["value"]) == before
