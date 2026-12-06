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


async def _api_token(client: AsyncClient, scope: str = "write") -> str:
    r = await client.post("/api/auth/tokens", json={"name": "mcp", "scope": scope})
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
    assert {
        "search_pages", "read_page", "list_child_pages", "get_backlinks",
        "create_page", "update_page", "edit_page",
    } <= names


@pytest.mark.asyncio
async def test_get_is_refused_instead_of_opening_an_idle_stream(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        r = await asyncio.wait_for(mc.get("/mcp", headers={"Accept": "text/event-stream"}), timeout=5)
    assert r.status_code == 405
    assert r.headers["allow"] == "POST"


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


def _error_text(result: dict) -> str:
    assert result.get("isError") is True, result
    return result["content"][0]["text"]


@pytest.mark.asyncio
async def test_read_scoped_token_cannot_use_write_tools(auth_client):
    page = await _create_page(auth_client, "Read only", "body")
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        read = await _call_tool(mc, "read_page", {"slug": page["slug"]})
        created = await _call_tool(mc, "create_page", {"title": "Nope"})
        updated = await _call_tool(
            mc, "update_page",
            {"slug": page["slug"], "base_version": page["version"], "content_md": "x"},
        )

    assert not read.get("isError")
    assert "read-only" in _error_text(created)
    assert "read-only" in _error_text(updated)
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "body"


@pytest.mark.asyncio
async def test_create_page_under_a_parent(auth_client):
    parent = await _create_page(auth_client, "Handbook")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "create_page",
            {"title": "Onboarding", "content_md": "Welcome", "parent_slug": parent["slug"]},
        )

    assert not result.get("isError"), result
    created = result["structuredContent"]
    assert created["title"] == "Onboarding"
    assert created["version"] == 1
    got = (await auth_client.get(f"/api/pages/{created['slug']}")).json()
    assert got["content_md"] == "Welcome"
    assert got["parent_id"] == parent["id"]


@pytest.mark.asyncio
async def test_create_page_at_top_level(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "create_page", {"title": "Loose"})
    got = (await auth_client.get(f"/api/pages/{result['structuredContent']['slug']}")).json()
    assert got["parent_id"] is None


@pytest.mark.asyncio
async def test_create_page_with_blank_title_fails(auth_client, db):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "create_page", {"title": "   "})
    _error_text(result)
    rows = await db.execute_fetchall("SELECT id FROM pages WHERE title = '   '")
    assert rows == []


@pytest.mark.asyncio
async def test_create_page_under_a_parent_without_write_access_fails(auth_client, db):
    async with await _other_user_client(db, "mcp_create_owner") as owner:
        parent = await _create_page(owner, "Owner space")
    owner_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'mcp_create_owner'"))[0]["id"]
    await _restrict_to(db, parent["id"], owner_id)

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "create_page", {"title": "Intruder", "parent_slug": parent["slug"]}
        )
    _error_text(result)
    rows = await db.execute_fetchall("SELECT id FROM pages WHERE title = 'Intruder'")
    assert rows == []


@pytest.mark.asyncio
async def test_update_page_replaces_content_and_bumps_version(auth_client):
    page = await _create_page(auth_client, "Draft", "old body")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "update_page",
            {"slug": page["slug"], "base_version": page["version"],
             "title": "Final", "content_md": "new body"},
        )

    assert not result.get("isError"), result
    assert result["structuredContent"]["version"] == page["version"] + 1
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert (got["title"], got["content_md"]) == ("Final", "new body")
    saved = (await auth_client.get(f"/api/pages/{page['slug']}/versions/1")).json()
    assert saved["content_md"] == "old body"


@pytest.mark.asyncio
async def test_update_page_with_stale_version_is_rejected(auth_client):
    page = await _create_page(auth_client, "Contended", "v1")
    r = await auth_client.put(
        f"/api/pages/{page['slug']}", json={"content_md": "v2", "base_version": page["version"]}
    )
    assert r.status_code == 200
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "update_page",
            {"slug": page["slug"], "base_version": page["version"], "content_md": "clobber"},
        )

    text = _error_text(result)
    assert "modified by someone else" in text
    assert f"current version is {page['version'] + 1}" in text
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "v2"


@pytest.mark.asyncio
async def test_update_page_needs_title_or_content(auth_client):
    page = await _create_page(auth_client, "Untouched", "x")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "update_page", {"slug": page["slug"], "base_version": page["version"]}
        )
    _error_text(result)


@pytest.mark.asyncio
async def test_update_page_without_write_access_fails(auth_client, db):
    async with await _other_user_client(db, "mcp_update_owner") as owner:
        page = await _create_page(owner, "Owned", "mine")
    owner_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'mcp_update_owner'"))[0]["id"]
    me_id = (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'testuser'"))[0]["id"]
    await _restrict_to(db, page["id"], owner_id)
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'read')",
        (page["id"], me_id),
    )
    await db.commit()
    from app.services.acl import invalidate_readable_cache
    invalidate_readable_cache()

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "update_page",
            {"slug": page["slug"], "base_version": page["version"], "content_md": "hijack"},
        )
    assert "write permission" in _error_text(result)


@pytest.mark.asyncio
async def test_edit_page_replaces_a_unique_snippet(auth_client):
    page = await _create_page(auth_client, "Runbook", "1. stop\n2. deploy\n3. start")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "edit_page",
            {"slug": page["slug"], "base_version": page["version"],
             "old_text": "2. deploy", "new_text": "2. migrate\n3. deploy"},
        )

    assert not result.get("isError"), result
    assert result["structuredContent"]["version"] == page["version"] + 1
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "1. stop\n2. migrate\n3. deploy\n3. start"


@pytest.mark.asyncio
async def test_edit_page_rejects_missing_or_ambiguous_snippet(auth_client):
    page = await _create_page(auth_client, "Repeats", "todo\ntodo")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        missing = await _call_tool(
            mc, "edit_page",
            {"slug": page["slug"], "base_version": page["version"],
             "old_text": "absent", "new_text": "x"},
        )
        ambiguous = await _call_tool(
            mc, "edit_page",
            {"slug": page["slug"], "base_version": page["version"],
             "old_text": "todo", "new_text": "done"},
        )

    assert "not found" in _error_text(missing)
    assert "2 times" in _error_text(ambiguous)
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "todo\ntodo"


@pytest.mark.asyncio
async def test_edit_page_with_stale_version_is_rejected(auth_client):
    page = await _create_page(auth_client, "Race", "alpha beta")
    await auth_client.put(
        f"/api/pages/{page['slug']}", json={"content_md": "alpha gamma", "base_version": page["version"]}
    )
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "edit_page",
            {"slug": page["slug"], "base_version": page["version"],
             "old_text": "alpha", "new_text": "omega"},
        )
    assert "modified by someone else" in _error_text(result)
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "alpha gamma"


@pytest.mark.asyncio
async def test_create_page_rejects_an_oversized_title(auth_client):
    from app.schemas import MAX_TITLE_LENGTH

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "create_page", {"title": "a" * (MAX_TITLE_LENGTH + 1)})

    assert result.get("isError") is True, result
