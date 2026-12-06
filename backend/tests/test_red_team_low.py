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
