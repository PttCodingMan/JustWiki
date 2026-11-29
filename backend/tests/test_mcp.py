"""MCP endpoint (/mcp): API-token auth and the read-only page tools."""
import asyncio
import itertools

import pytest
from httpx import AsyncClient, ASGITransport

from app.auth import create_token
from app.main import app
from app.mcp_server import mcp_session_manager

_ids = itertools.count(1)
_MCP_HEADERS = {"Accept": "application/json, text/event-stream"}


@pytest.fixture(autouse=True)
async def _mcp_running():
    # pytest-asyncio may tear a fixture down in another task than it set it
    # up in, which the session manager's task group refuses; keep the
    # manager in one task of its own.
    started, stop = asyncio.Event(), asyncio.Event()

    async def run():
        async with mcp_session_manager():
            started.set()
            await stop.wait()

    task = asyncio.create_task(run())
    await started.wait()
    yield
    stop.set()
    await task


async def _api_token(client: AsyncClient) -> str:
    r = await client.post("/api/auth/tokens", json={"name": "mcp"})
    assert r.status_code == 201
    return r.json()["token"]


def _mcp_client(token: str | None) -> AsyncClient:
    headers = dict(_MCP_HEADERS)
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=headers)


async def _rpc(client: AsyncClient, method: str, params: dict | None = None):
    return await client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": next(_ids), "method": method, "params": params or {}},
    )


async def _call_tool(client: AsyncClient, name: str, arguments: dict) -> dict:
    r = await _rpc(client, "tools/call", {"name": name, "arguments": arguments})
    assert r.status_code == 200, r.text
    return r.json()["result"]


async def _create_page(client: AsyncClient, title: str, content_md: str = "", parent_id=None) -> dict:
    r = await client.post(
        "/api/pages", json={"title": title, "content_md": content_md, "parent_id": parent_id}
    )
    assert r.status_code == 201, r.text
    return r.json()


async def _other_user_client(db, username: str) -> AsyncClient:
    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,))
    if rows:
        user_id = rows[0]["id"]
    else:
        cursor = await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, 'x', 'editor')",
            (username,),
        )
        await db.commit()
        user_id = cursor.lastrowid
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {create_token(user_id, username, 'editor')}"},
    )


async def _restrict_to(db, page_id: int, user_id: int):
    from app.services.acl import invalidate_readable_cache

    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'write')",
        (page_id, user_id),
    )
    await db.commit()
    invalidate_readable_cache()


@pytest.mark.asyncio
async def test_request_without_token_is_rejected():
    async with _mcp_client(None) as mc:
        r = await _rpc(mc, "tools/list")
    assert r.status_code == 401
    assert r.headers["www-authenticate"].startswith("Bearer")


@pytest.mark.asyncio
async def test_session_jwt_is_rejected(auth_user):
    async with _mcp_client(auth_user["token"]) as mc:
        r = await _rpc(mc, "tools/list")
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_revoked_api_token_is_rejected(auth_client):
    token = await _api_token(auth_client)
    tokens = (await auth_client.get("/api/auth/tokens")).json()
    token_id = next(t["id"] for t in tokens if token.startswith(t["prefix"]))
    assert (await auth_client.delete(f"/api/auth/tokens/{token_id}")).status_code in (200, 204)

    async with _mcp_client(token) as mc:
        r = await _rpc(mc, "tools/list")
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_tools_list_offers_read_tools(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        r = await _rpc(mc, "tools/list")
    assert r.status_code == 200, r.text
    names = {t["name"] for t in r.json()["result"]["tools"]}
    assert {"search_pages", "read_page", "list_child_pages", "get_backlinks"} <= names


@pytest.mark.asyncio
async def test_search_pages_finds_page_by_content(auth_client):
    page = await _create_page(auth_client, "MCP 部署筆記", "部署前先跑 zebrafinch 檢查")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "search_pages", {"query": "zebrafinch"})

    assert not result.get("isError")
    hits = result["structuredContent"]["results"]
    assert [h["slug"] for h in hits] == [page["slug"]]
    assert hits[0]["title"] == "MCP 部署筆記"
    assert "zebrafinch" in hits[0]["snippet"]
    assert "<mark>" not in hits[0]["snippet"]


@pytest.mark.asyncio
async def test_search_pages_skips_pages_the_token_owner_cannot_read(auth_client, db):
    async with await _other_user_client(db, "mcp_search_owner") as owner:
        hidden = await _create_page(owner, "Hidden", "secret quokkaword here")
    owner_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'mcp_search_owner'"))[0]["id"]
    await _restrict_to(db, hidden["id"], owner_id)

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "search_pages", {"query": "quokkaword"})
    assert result["structuredContent"]["results"] == []


@pytest.mark.asyncio
async def test_read_page_returns_markdown_and_version(auth_client):
    page = await _create_page(auth_client, "Runbook", "# Steps\n\n1. restart")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "read_page", {"slug": page["slug"]})

    assert not result.get("isError")
    body = result["structuredContent"]
    assert body["slug"] == page["slug"]
    assert body["title"] == "Runbook"
    assert body["content_md"] == "# Steps\n\n1. restart"
    assert body["version"] == page["version"]
    assert body["author_name"] == "testuser"


@pytest.mark.asyncio
async def test_read_page_does_not_count_as_a_view(auth_client, db):
    page = await _create_page(auth_client, "Counted", "x")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        await _call_tool(mc, "read_page", {"slug": page["slug"]})

    rows = await db.execute_fetchall("SELECT view_count FROM pages WHERE id = ?", (page["id"],))
    assert rows[0]["view_count"] == 0


@pytest.mark.asyncio
async def test_read_page_reports_missing_and_unreadable_pages_the_same_way(auth_client, db):
    async with await _other_user_client(db, "mcp_read_owner") as owner:
        hidden = await _create_page(owner, "Private", "x")
    owner_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'mcp_read_owner'"))[0]["id"]
    await _restrict_to(db, hidden["id"], owner_id)

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        missing = await _call_tool(mc, "read_page", {"slug": "doesNotExist"})
        denied = await _call_tool(mc, "read_page", {"slug": hidden["slug"]})

    assert missing["isError"] is True
    assert denied["isError"] is True
    assert missing["content"][0]["text"] == denied["content"][0]["text"]


@pytest.mark.asyncio
async def test_list_child_pages_lists_children_of_a_page(auth_client):
    parent = await _create_page(auth_client, "Parent")
    child = await _create_page(auth_client, "Child", parent_id=parent["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_child_pages", {"slug": parent["slug"]})

    pages = result["structuredContent"]["pages"]
    assert [(p["slug"], p["title"]) for p in pages] == [(child["slug"], "Child")]


@pytest.mark.asyncio
async def test_list_child_pages_without_slug_lists_top_level_pages(auth_client):
    parent = await _create_page(auth_client, "Top level")
    child = await _create_page(auth_client, "Nested", parent_id=parent["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_child_pages", {})

    slugs = {p["slug"] for p in result["structuredContent"]["pages"]}
    assert parent["slug"] in slugs
    assert child["slug"] not in slugs


@pytest.mark.asyncio
async def test_get_backlinks_lists_pages_linking_here(auth_client):
    target = await _create_page(auth_client, "Target")
    source = await _create_page(auth_client, "Source", f"see [[{target['slug']}]]")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "get_backlinks", {"slug": target["slug"]})

    pages = result["structuredContent"]["pages"]
    assert [p["slug"] for p in pages] == [source["slug"]]
