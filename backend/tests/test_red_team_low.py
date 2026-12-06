"""Low/Info findings from a red-team pass: input limits, existence leaks and
response headers that the earlier hardening rounds left open."""
import pytest

from app.schemas import MAX_TITLE_LENGTH


# ── Page titles have a length cap ─────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_page_rejects_an_oversized_title(auth_client):
    res = await auth_client.post("/api/pages", json={"title": "a" * (MAX_TITLE_LENGTH + 1)})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_create_page_accepts_a_title_at_the_cap(auth_client):
    res = await auth_client.post("/api/pages", json={"title": "a" * MAX_TITLE_LENGTH})
    assert res.status_code == 201


@pytest.mark.asyncio
async def test_update_page_rejects_an_oversized_title(auth_client):
    page = (await auth_client.post("/api/pages", json={"title": "Short"})).json()
    res = await auth_client.put(
        f"/api/pages/{page['slug']}",
        json={"title": "a" * (MAX_TITLE_LENGTH + 1), "base_version": page["version"]},
    )
    assert res.status_code == 422
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["title"] == "Short"


@pytest.mark.asyncio
async def test_draft_rejects_an_oversized_title(auth_client):
    page = (await auth_client.post("/api/pages", json={"title": "Drafted"})).json()
    res = await auth_client.put(
        f"/api/pages/{page['slug']}/draft",
        json={"title": "a" * (MAX_TITLE_LENGTH + 1), "content_md": "x", "base_version": 1},
    )
    assert res.status_code == 422


# ── API token creation refuses fields it doesn't know ────────────────────

@pytest.mark.asyncio
async def test_token_create_rejects_an_unknown_scopes_field(auth_client):
    # `scopes` (plural) used to be dropped silently, minting a write token.
    res = await auth_client.post("/api/auth/tokens", json={"name": "x", "scopes": ["bogus"]})
    assert res.status_code == 422
    listed = (await auth_client.get("/api/auth/tokens")).json()
    assert all(t["name"] != "x" for t in listed)


@pytest.mark.asyncio
async def test_token_create_rejects_an_unknown_scope(auth_client):
    res = await auth_client.post("/api/auth/tokens", json={"name": "x", "scope": "bogus"})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_token_create_accepts_known_scopes(auth_client):
    for scope in ("read", "write"):
        res = await auth_client.post("/api/auth/tokens", json={"name": scope, "scope": scope})
        assert res.status_code == 201
        assert res.json()["scope"] == scope


# ── The home page setting must name a live page ───────────────────────────

@pytest.mark.asyncio
async def test_home_page_slug_rejects_a_missing_page(admin_client):
    res = await admin_client.put("/api/settings", json={"home_page_slug": "noSuchPg"})
    assert res.status_code == 422
    assert (await admin_client.get("/api/settings")).json()["home_page_slug"] != "noSuchPg"


@pytest.mark.asyncio
async def test_home_page_slug_rejects_a_trashed_page(admin_client):
    slug = (await admin_client.post("/api/pages", json={"title": "Gone"})).json()["slug"]
    await admin_client.delete(f"/api/pages/{slug}")
    res = await admin_client.put("/api/settings", json={"home_page_slug": slug})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_home_page_slug_accepts_a_live_page_and_can_be_cleared(admin_client):
    slug = (await admin_client.post("/api/pages", json={"title": "Home"})).json()["slug"]
    res = await admin_client.put("/api/settings", json={"home_page_slug": f" {slug} "})
    assert res.status_code == 200
    assert res.json()["home_page_slug"] == slug

    res = await admin_client.put("/api/settings", json={"home_page_slug": ""})
    assert res.status_code == 200
    assert res.json()["home_page_slug"] == ""


@pytest.mark.asyncio
async def test_saving_settings_keeps_a_home_page_deleted_since(admin_client):
    # The admin form sends every field; a home page trashed after it was
    # chosen must not stop the other settings from saving.
    slug = (await admin_client.post("/api/pages", json={"title": "Old home"})).json()["slug"]
    await admin_client.put("/api/settings", json={"home_page_slug": slug})
    await admin_client.delete(f"/api/pages/{slug}")

    res = await admin_client.put(
        "/api/settings", json={"site_name": "Still saves", "home_page_slug": slug}
    )
    assert res.status_code == 200
    assert res.json()["site_name"] == "Still saves"
    await admin_client.put("/api/settings", json={"home_page_slug": "", "site_name": ""})


# ── Response headers ──────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_responses_are_same_origin_resources(client):
    res = await client.get("/api/health")
    assert res.headers["cross-origin-resource-policy"] == "same-origin"


# ── API docs can be switched off ──────────────────────────────────────────

@pytest.mark.asyncio
async def test_api_docs_are_served_by_default(client):
    from app.config import settings

    assert settings.EXPOSE_API_DOCS is True
    assert (await client.get("/openapi.json")).status_code == 200
    assert (await client.get("/docs")).status_code == 200
    assert (await client.get("/redoc")).status_code == 200


@pytest.mark.asyncio
async def test_api_docs_off_serves_none_of_them():
    from fastapi import FastAPI
    from httpx import AsyncClient, ASGITransport

    from app.config import Settings
    from app.main import api_docs_urls

    cfg = Settings(_env_file=None, EXPOSE_API_DOCS=False)
    probe = FastAPI(**api_docs_urls(cfg))
    async with AsyncClient(transport=ASGITransport(app=probe), base_url="http://test") as c:
        for path in ("/openapi.json", "/docs", "/redoc", "/docs/oauth2-redirect"):
            assert (await c.get(path)).status_code == 404, path


@pytest.mark.asyncio
async def test_api_docs_off_on_the_real_app_serves_the_spa_shell_with_csp(
    client, monkeypatch, tmp_path
):
    # The app is built at import time, so reproduce what EXPOSE_API_DOCS=false
    # gives it: no docs routes, no CSP exemption, and the built SPA installed.
    from app import main
    from app.config import Settings
    from app.spa import install_spa

    off = Settings(_env_file=None, EXPOSE_API_DOCS=False)
    docs_paths = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
    monkeypatch.setattr(
        main.app.router, "routes",
        [r for r in main.app.router.routes if getattr(r, "path", None) not in docs_paths],
    )
    monkeypatch.setattr(main, "_CSP_EXEMPT_PREFIXES", main.csp_exempt_prefixes(off))
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>shell</title>")
    monkeypatch.setattr(main.app.router, "default", main.app.router.default)
    assert install_spa(main.app, dist)

    for path in ("/docs", "/redoc", "/openapi.json"):
        res = await client.get(path)
        assert "shell" in res.text, path
        assert "openapi" not in res.text.lower(), path
        assert "content-security-policy" in res.headers, path


def test_csp_exemption_follows_the_docs_setting():
    from app.config import Settings
    from app.main import csp_exempt_prefixes

    assert csp_exempt_prefixes(Settings(_env_file=None, EXPOSE_API_DOCS=True)) == ("/docs", "/redoc")
    assert csp_exempt_prefixes(Settings(_env_file=None, EXPOSE_API_DOCS=False)) == ()


def test_api_docs_setting_reads_the_environment(monkeypatch):
    from app.config import Settings
    from app.main import api_docs_urls

    monkeypatch.setenv("EXPOSE_API_DOCS", "false")
    assert api_docs_urls(Settings(_env_file=None)) == {
        "docs_url": None, "redoc_url": None, "openapi_url": None,
    }
    monkeypatch.setenv("EXPOSE_API_DOCS", "true")
    assert api_docs_urls(Settings(_env_file=None)) == {}


# ── Diagram DELETE doesn't reveal diagrams the caller can't see ──────────

async def _diagram_on_page(client, page_title: str) -> tuple[dict, int]:
    page = (await client.post("/api/pages", json={"title": page_title})).json()
    d = await client.post(
        "/api/diagrams", json={"name": "d", "xml_data": "<x/>", "page_id": page["id"]}
    )
    assert d.status_code == 201, d.text
    return page, d.json()["id"]


@pytest.mark.asyncio
async def test_diagram_delete_on_a_hidden_page_is_404(admin_client, auth_client, admin_user):
    page, diagram_id = await _diagram_on_page(admin_client, "Private diagrams")
    rows = {"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]}
    assert (await admin_client.put(f"/api/pages/{page['slug']}/acl", json=rows)).status_code == 200

    assert (await auth_client.get(f"/api/diagrams/{diagram_id}")).status_code == 404
    assert (await auth_client.delete(f"/api/diagrams/{diagram_id}")).status_code == 404
    assert (await admin_client.get(f"/api/diagrams/{diagram_id}")).status_code == 200


@pytest.mark.asyncio
async def test_diagram_delete_on_a_readable_page_is_still_admin_only(admin_client, auth_client):
    _, diagram_id = await _diagram_on_page(auth_client, "Open diagrams")

    assert (await auth_client.get(f"/api/diagrams/{diagram_id}")).status_code == 200
    assert (await auth_client.delete(f"/api/diagrams/{diagram_id}")).status_code == 403
    assert (await admin_client.delete(f"/api/diagrams/{diagram_id}")).status_code == 204


@pytest.mark.asyncio
async def test_diagram_delete_of_a_missing_diagram_is_404_for_everyone(auth_client):
    assert (await auth_client.delete("/api/diagrams/99999999")).status_code == 404


# ── Replying to a comment without write access ───────────────────────────

async def _user_client(db, username: str, role: str):
    from httpx import AsyncClient, ASGITransport

    from app.auth import create_token, hash_password
    from app.main import app

    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,))
    if rows:
        uid = rows[0]["id"]
    else:
        cur = await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
            (username, hash_password("pw"), role),
        )
        await db.commit()
        uid = cur.lastrowid
    client = AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {create_token(uid, username, role)}"},
    )
    return uid, client


async def _thread(admin_client, title: str) -> tuple[dict, int]:
    page = (await admin_client.post("/api/pages", json={"title": title})).json()
    c = await admin_client.post(f"/api/pages/{page['slug']}/comments", json={"content": "root"})
    assert c.status_code == 201, c.text
    return page, c.json()["id"]


@pytest.mark.asyncio
async def test_viewer_reply_is_403(db, admin_client):
    page, root = await _thread(admin_client, "Viewer reply")
    _, viewer = await _user_client(db, "rt_viewer", "viewer")
    async with viewer:
        res = await viewer.post(
            f"/api/pages/{page['slug']}/comments", json={"content": "hi", "parent_id": root}
        )
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_read_only_acl_reply_is_403(db, admin_client, admin_user):
    page, root = await _thread(admin_client, "Read-only reply")
    uid, reader = await _user_client(db, "rt_reader", "editor")
    rows = {"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
        {"principal_type": "user", "principal_id": uid, "permission": "read"},
    ]}
    assert (await admin_client.put(f"/api/pages/{page['slug']}/acl", json=rows)).status_code == 200
    async with reader:
        assert (await reader.get(f"/api/pages/{page['slug']}/comments")).status_code == 200
        res = await reader.post(
            f"/api/pages/{page['slug']}/comments", json={"content": "hi", "parent_id": root}
        )
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_reply_on_a_page_the_caller_cannot_read_is_404(db, admin_client, admin_user):
    # No access at all: 404, so the page's existence stays hidden.
    page, root = await _thread(admin_client, "Hidden reply")
    _, outsider = await _user_client(db, "rt_outsider", "editor")
    rows = {"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]}
    assert (await admin_client.put(f"/api/pages/{page['slug']}/acl", json=rows)).status_code == 200
    async with outsider:
        res = await outsider.post(
            f"/api/pages/{page['slug']}/comments", json={"content": "hi", "parent_id": root}
        )
    assert res.status_code == 404
