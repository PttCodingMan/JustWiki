"""Upgrading from every released version keeps the data intact.

Each directory under fixtures/upgrade/ holds a database (and media) written by
a released version through its own API, plus expected.json with what that
version answered. See scripts/make_upgrade_fixture.py. Each test boots the
current app on a copy through the real startup path, so migrations run the
way they do on a deployed instance, then checks the result through the API.
"""
import contextlib
import json
import re
import shutil
import sqlite3
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app import main
from app.config import settings
from app.database import close_db
from app.guide import GUIDE_PAGES, render_guide_page
from app.main import app
from app.migrations import MIGRATIONS
from app.services.acl import invalidate_readable_cache

FIXTURES = Path(__file__).parent / "fixtures" / "upgrade"
VERSIONS = sorted((p.name for p in FIXTURES.iterdir() if p.is_dir()), key=lambda v: tuple(map(int, v[1:].split("."))))

# 新增的權限等級（例如建立者在開放頁面上的 manage）不算改變結果；比的是能不能讀、能不能寫
_ACCESS = {"read": "read", "write": "write", "manage": "write", "admin": "admin"}


def _access(status: int, permission) -> str:
    if status == 404:
        return "none"
    return _ACCESS[permission]


def _snapshot(db_path: Path) -> dict:
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        has_diagrams = conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'diagrams'").fetchone()
        return {
            "pages": {r["id"]: dict(r) for r in conn.execute("SELECT * FROM pages")},
            "versions": {r["id"]: dict(r) for r in conn.execute("SELECT * FROM page_versions")},
            "backlinks": {(r[0], r[1]) for r in conn.execute("SELECT source_page_id, target_page_id FROM backlinks")},
            "media": {r["filename"]: r["original_name"] for r in conn.execute("SELECT * FROM media")},
            "diagrams": {r["id"]: r["name"] for r in conn.execute("SELECT * FROM diagrams")} if has_diagrams else {},
        }


_DRAWIO_EMBED = re.compile(r"::drawio\\?\[(\d+)\\?\]")


def _drawio_images(before: dict, after: dict) -> dict[str, str]:
    """The image markup the migration wrote for each diagram -> the embed it replaced."""
    id_of = {f"{name}.svg": did for did, name in before["diagrams"].items()}
    return {
        f"![{original[:-4]}](/api/media/{filename})": f"::drawio[{id_of[original]}]"
        for filename, original in after["media"].items()
        if filename not in before["media"] and original in id_of
    }


_SELF_ALIASED_LINK = re.compile(r"\[\[([^\]|]+)\|\1\]\]")


def _restore_slugs(content: str, new_to_old: dict[str, str]) -> str:
    # 遷移把舊 slug 換成隨機 hex slug，並把原本的 slug 留作連結文字（[[新|舊]]）；
    # 換回去後 [[舊|舊]] 與 [[舊]] 是同一個連結
    if not new_to_old:
        return content
    pattern = re.compile("|".join(re.escape(s) for s in sorted(new_to_old, key=len, reverse=True)))
    restored = pattern.sub(lambda m: new_to_old[m.group(0)], content)
    return _SELF_ALIASED_LINK.sub(r"[[\1]]", restored)


@pytest.fixture(params=VERSIONS)
async def upgraded_db(request, tmp_path, monkeypatch):
    src = FIXTURES / request.param
    expected = json.loads((src / "expected.json").read_text())
    data = tmp_path / "data"
    data.mkdir()
    shutil.copy(src / "just-wiki.db", data / "just-wiki.db")
    shutil.copytree(src / "media", data / "media")
    before = _snapshot(data / "just-wiki.db")

    # conftest 綁定的是共用測試資料庫；換成這份副本前先關掉連線池，
    # 可讀頁面快取以 user id 為鍵，也要清掉，否則會沿用上一個資料庫的結果
    await close_db()
    invalidate_readable_cache()
    monkeypatch.setattr(settings, "DB_PATH", str(data / "just-wiki.db"))
    monkeypatch.setattr(settings, "MEDIA_DIR", str(data / "media"))
    monkeypatch.setattr(settings, "DATA_DIR", str(data))
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", False)
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "")
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr("u" * 48))
    monkeypatch.setattr(settings, "ADMIN_USER", "admin")
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr(expected["admin_password"]))

    yield {"expected": expected, "before": before, "data": data}
    await close_db()


def _guide_pages_rewritten(db_path: Path, before: dict, after: dict) -> set[int]:
    """Ids of the guide pages that startup replaced with this release's guide."""
    with sqlite3.connect(db_path) as conn:
        row = conn.execute("SELECT value FROM site_settings WHERE key = 'guide_pages'").fetchone()
    if row is None:
        return set()
    slugs = {e["slug"] for pages in json.loads(row[0]).values() for e in pages.values() if e["hash"]}
    return {
        pid for pid, p in after["pages"].items()
        if p["slug"] in slugs and pid in before["pages"]
        and p["content_md"] != before["pages"][pid]["content_md"]
    }


@contextlib.asynccontextmanager
async def _booted(upgraded: dict):
    # lifespan 裡的 MCP session manager 要在同一個 task 進出，所以在測試本身裡啟動
    async with main.lifespan(app):
        upgraded["after"] = _snapshot(upgraded["data"] / "just-wiki.db")
        yield upgraded


@contextlib.asynccontextmanager
async def _sessions(expected: dict):
    """One logged-in client per fixture account, keyed by username."""
    logins = {"admin": expected["admin_password"], **expected["users"]}
    async with contextlib.AsyncExitStack() as stack:
        clients = {}
        for username, password in logins.items():
            client = await stack.enter_async_context(
                AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
            )
            r = await client.post("/api/auth/login", json={"username": username, "password": password})
            assert r.status_code == 200, r.text
            clients[username] = client
        yield clients


async def test_startup_applies_every_migration(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        with sqlite3.connect(upgraded["data"] / "just-wiki.db") as conn:
            applied = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
        assert applied == {v for v, _, _ in MIGRATIONS}


async def test_page_content_and_history_survive(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        before, after, expected = upgraded["before"], upgraded["after"], upgraded["expected"]
        assert after["pages"].keys() >= before["pages"].keys()
        user_pages = set(expected["page_ids"].values())
        # 新版導覽多出的頁面只會長在內建導覽的樹裡
        for pid in after["pages"].keys() - before["pages"].keys():
            assert after["pages"][pid]["parent_id"] in before["pages"].keys() - user_pages, pid
        new_to_old = {
            after["pages"][pid]["slug"]: p["slug"]
            for pid, p in before["pages"].items()
            if after["pages"][pid]["slug"] != p["slug"]
        }

        drawio_images = _drawio_images(before, after)

        def same_content(new_md: str, old_md: str, was_mindmap: bool) -> bool:
            if was_mindmap:
                return old_md.strip() in new_md
            # Draw.io 圖表轉成了 SVG 圖片（m027），換回原本的嵌入語法再比
            for image, embed in drawio_images.items():
                new_md = new_md.replace(image, embed)
            old_md = _DRAWIO_EMBED.sub(r"::drawio[\1]", old_md)
            return _restore_slugs(new_md, new_to_old) == old_md

        for pid, old in before["pages"].items():
            new = after["pages"][pid]
            for col in ("parent_id", "created_by", "created_at", "deleted_at"):
                assert new[col] == old[col], (pid, col)
            if pid not in user_pages:
                # 內建說明頁的文字屬於 app 自己，遷移會刻意改寫（舊內容另存成一個版本），
                # 沒人改過的導覽頁也會換成這一版的導覽（標題可能跟著換）
                continue
            assert new["title"] == old["title"], pid
            assert new["version"] == old["version"], pid
            assert same_content(new["content_md"], old["content_md"], old.get("page_type") == "mindmap"), pid

        assert after["versions"].keys() >= before["versions"].keys()
        for vid, old in before["versions"].items():
            new = after["versions"][vid]
            for col in ("page_id", "title", "version_num", "edited_by", "edited_at"):
                assert new[col] == old[col], (vid, col)
            page = before["pages"][old["page_id"]]
            if old["page_id"] in user_pages:
                assert same_content(new["content_md"], old["content_md"], page.get("page_type") == "mindmap"), vid
        first_added: dict[int, dict] = {}
        for vid in sorted(after["versions"].keys() - before["versions"].keys()):
            added = after["versions"][vid]
            assert added["page_id"] not in user_pages
            first_added.setdefault(added["page_id"], added)
        for pid, added in first_added.items():
            if pid not in before["pages"]:
                continue
            # 第一個新增的版本是遷移改寫前的內容（之後的遷移可能再疊加改寫），
            # 或是導覽頁直接換成這一版的導覽
            old = before["pages"][pid]
            assert (
                same_content(added["content_md"], old["content_md"], old.get("page_type") == "mindmap")
                or added["content_md"] == after["pages"][pid]["content_md"]
            ), pid

        # 連結改用新 slug 後仍指向同一頁；換成新版導覽的頁面連到的是新導覽的頁面
        rewritten = _guide_pages_rewritten(upgraded["data"] / "just-wiki.db", before, after)
        assert after["backlinks"] >= {link for link in before["backlinks"] if link[0] not in rewritten}


async def test_untouched_guide_pages_become_this_release_s_guide(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        after = upgraded["after"]
        with sqlite3.connect(upgraded["data"] / "just-wiki.db") as conn:
            row = conn.execute("SELECT value FROM site_settings WHERE key = 'guide_home_slugs'").fetchone()
            if row is None:
                pytest.skip("this version had no built-in guide")
            homes = json.loads(row[0])
            record = json.loads(conn.execute(
                "SELECT value FROM site_settings WHERE key = 'guide_pages'"
            ).fetchone()[0])
        by_slug = {p["slug"]: p for p in after["pages"].values()}
        for lang, root_slug in homes.items():
            pages = record[lang]
            assert pages["index"]["slug"] == root_slug
            slugs = {n: e["slug"] for n, e in pages.items() if e["slug"] in by_slug}
            for name, _ in GUIDE_PAGES:
                page = by_slug.get(pages[name]["slug"])
                if not page or page["deleted_at"] or (page["version"] > 1 and not pages[name]["hash"]):
                    continue
                assert (page["title"], page["content_md"]) == render_guide_page(lang, name, slugs), (lang, name)


async def test_permissions_are_unchanged(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        expected = upgraded["expected"]
        slugs = {pid: p["slug"] for pid, p in upgraded["after"]["pages"].items()}
        async with _sessions(expected) as clients:
            for user, client in clients.items():
                for key, old in expected["permissions"][user].items():
                    r = await client.get(f"/api/pages/{slugs[expected['page_ids'][key]]}")
                    old_access = "none" if old == 404 else _ACCESS[old]
                    new_access = _access(r.status_code, r.json().get("effective_permission"))
                    assert new_access == old_access, (user, key)


async def test_comments_tags_and_notifications_survive(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        expected = upgraded["expected"]
        slugs = {pid: p["slug"] for pid, p in upgraded["after"]["pages"].items()}
        async with _sessions(expected) as clients:
            admin = clients["admin"]
            for key, contents in expected["comments"].items():
                r = await admin.get(f"/api/pages/{slugs[expected['page_ids'][key]]}/comments")
                assert [c["content"] for c in r.json()["comments"]] == contents
            for key, tags in expected["tags"].items():
                r = await admin.get(f"/api/pages/{slugs[expected['page_ids'][key]]}/tags")
                assert sorted(t["name"] for t in r.json()) == tags
            for user, client in clients.items():
                r = await client.get("/api/notifications")
                assert sorted([n["event"], n["page_id"]] for n in r.json()["items"]) == expected["notifications"][user]
            r = await admin.get("/api/trash")
            assert expected["page_ids"]["trashed"] in {p["id"] for p in r.json()["items"]}


async def test_media_and_diagrams_stay_referenced(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        expected = upgraded["expected"]
        async with _sessions(expected) as clients:
            admin = clients["admin"]
            r = await admin.get(f"/api/media/{expected['media_filename']}")
            assert r.status_code == 200
            media = {m["filename"]: m for m in (await admin.get("/api/media")).json()}
            referenced = {p["id"] for p in media[expected["media_filename"]]["referenced_pages"]}
            assert expected["page_ids"]["root"] in referenced

            if "diagram_id" not in expected:
                return
            # 有 Draw.io 的版本：圖表變成根頁面引用的 SVG 圖片
            diagram = upgraded["before"]["diagrams"][expected["diagram_id"]]
            converted = [m for m in media.values() if m["original_name"] == f"{diagram}.svg"]
            assert len(converted) == 1
            assert expected["page_ids"]["root"] in {p["id"] for p in converted[0]["referenced_pages"]}
            r = await admin.get(f"/api/media/{converted[0]['filename']}")
            assert r.status_code == 200
            assert "部署" in r.text
            r = await admin.get(f"/api/diagrams/{expected['diagram_id']}")
            assert r.status_code == 404


async def test_api_token_still_authenticates(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        expected = upgraded["expected"]
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
            headers={"Authorization": f"Bearer {expected['token']}"},
        ) as client:
            r = await client.get("/api/auth/me")
            assert r.status_code == 200
            assert r.json()["username"] == "alice"


async def test_search_finds_existing_content(upgraded_db):
    async with _booted(upgraded_db) as upgraded:
        expected = upgraded["expected"]
        async with _sessions(expected) as clients:
            for user, client in clients.items():
                for q, old_ids in expected["search"][user].items():
                    r = await client.get("/api/search", params={"q": q})
                    found = {hit["id"] for hit in r.json()["results"]}
                    assert set(old_ids) <= found, (user, q)
