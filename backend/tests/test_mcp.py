"""MCP endpoint (/mcp): API-token auth and the read-only page tools."""
import asyncio
import base64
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
        "search_pages", "find_passages", "read_page", "get_page_outline",
        "list_child_pages", "get_backlinks",
        "create_page", "update_page", "edit_page",
        "find_orphan_pages", "find_broken_links", "set_page_tags", "move_page",
        "list_page_versions", "read_page_version",
        "delete_page", "revert_page", "diff_page_versions", "list_tags",
        "list_comments", "add_comment", "resolve_comment",
        "list_due_reviews", "verify_page",
        "upload_media", "read_media",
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
async def test_token_with_a_root_writes_only_inside_it(auth_client, db):
    root = await _create_page(auth_client, "Agent wiki")
    outside = await _create_page(auth_client, "Shared notes", "original")
    r = await auth_client.post("/api/auth/tokens", json={"name": "mcp-root", "root_slug": root["slug"]})
    token = r.json()["token"]
    async with _mcp_client(token) as mc:
        inside = await _call_tool(mc, "create_page", {"title": "Source summary", "parent_slug": root["slug"]})
        top = await _call_tool(mc, "create_page", {"title": "Escaped page"})
        edit = await _call_tool(
            mc, "update_page", {"slug": outside["slug"], "content_md": "changed", "base_version": 1}
        )
        read = await _call_tool(mc, "read_page", {"slug": outside["slug"]})

    assert not inside.get("isError"), inside
    _error_text(top)
    _error_text(edit)
    assert read["structuredContent"]["content_md"] == "original"
    assert await db.execute_fetchall("SELECT id FROM pages WHERE title = 'Escaped page'") == []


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


async def _user_id(db, username: str) -> int:
    return (await db.execute_fetchall(
        "SELECT id FROM users WHERE username = ?", (username,)))[0]["id"]


async def _hidden_page(db, owner_name: str, title: str, content_md: str = "", parent_id=None) -> dict:
    async with await _other_user_client(db, owner_name) as owner:
        page = await _create_page(owner, title, content_md, parent_id=parent_id)
    await _restrict_to(db, page["id"], await _user_id(db, owner_name))
    return page


def _error_detail(result: dict) -> str:
    """The error message without the SDK's "Error executing tool <name>: " prefix."""
    return _error_text(result).rsplit(": ", 1)[-1]


def _slugs(result: dict) -> set[str]:
    assert not result.get("isError"), result
    return {p["slug"] for p in result["structuredContent"]["pages"]}


@pytest.mark.asyncio
async def test_find_orphan_pages_lists_pages_under_a_root_that_nothing_links_to(auth_client):
    root = await _create_page(auth_client, "Root")
    linked = await _create_page(auth_client, "Linked", parent_id=root["id"])
    lonely = await _create_page(auth_client, "Lonely", parent_id=root["id"])
    linker = await _create_page(
        auth_client, "Linker", f"see [[{linked['slug']}|it]]", parent_id=root["id"]
    )
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_orphan_pages", {"under": root["slug"]})

    assert _slugs(result) == {lonely["slug"], linker["slug"]}


@pytest.mark.asyncio
async def test_find_orphan_pages_without_root_covers_the_whole_wiki(auth_client):
    root = await _create_page(auth_client, "Root")
    nested = await _create_page(auth_client, "Nested", parent_id=root["id"])
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_orphan_pages", {})

    assert {root["slug"], nested["slug"]} <= _slugs(result)


@pytest.mark.asyncio
async def test_find_orphan_pages_ignores_links_from_trashed_or_unreadable_pages(auth_client, db):
    root = await _create_page(auth_client, "Root")
    by_trashed = await _create_page(auth_client, "Linked from trash", parent_id=root["id"])
    by_hidden = await _create_page(auth_client, "Linked from hidden", parent_id=root["id"])
    trashed = await _create_page(auth_client, "Trashed", f"[[{by_trashed['slug']}]]")
    assert (await auth_client.delete(f"/api/pages/{trashed['slug']}")).status_code == 200
    await _hidden_page(db, "mcp_orphan_owner", "Hidden", f"[[{by_hidden['slug']}]]")

    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_orphan_pages", {"under": root["slug"]})

    assert _slugs(result) == {by_trashed["slug"], by_hidden["slug"]}


@pytest.mark.asyncio
async def test_find_orphan_pages_leaves_out_pages_the_caller_cannot_read(auth_client, db):
    root = await _create_page(auth_client, "Root")
    hidden = await _hidden_page(db, "mcp_orphan_hider", "Hidden child", parent_id=root["id"])
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        under_root = await _call_tool(mc, "find_orphan_pages", {"under": root["slug"]})
        whole_wiki = await _call_tool(mc, "find_orphan_pages", {})

    assert _slugs(under_root) == set()
    assert hidden["slug"] not in _slugs(whole_wiki)


@pytest.mark.asyncio
async def test_lint_tools_report_a_missing_or_unreadable_root_like_read_page(auth_client, db):
    hidden = await _hidden_page(db, "mcp_lint_root_owner", "Private root")
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        read = await _call_tool(mc, "read_page", {"slug": hidden["slug"]})
        for tool in ("find_orphan_pages", "find_broken_links"):
            missing = await _call_tool(mc, tool, {"under": "doesNotExist"})
            denied = await _call_tool(mc, tool, {"under": hidden["slug"]})
            assert _error_detail(missing) == _error_detail(denied) == _error_detail(read)


def _broken(result: dict) -> set[tuple[str, str]]:
    assert not result.get("isError"), result
    return {(link["source_slug"], link["target_slug"]) for link in result["structuredContent"]["links"]}


@pytest.mark.asyncio
async def test_find_broken_links_reports_links_to_pages_that_do_not_exist(auth_client):
    root = await _create_page(auth_client, "Root")
    target = await _create_page(auth_client, "Target", parent_id=root["id"])
    source = await _create_page(
        auth_client, "Source",
        f"[[{target['slug']}]] [[noSuchA|gone]] ![[noSuchB]] [ok](/page/{target['slug']}) "
        "[bad](/page/noSuchC)\n\n`[[inCode]]`\n\n```\n[[inFence]]\n```\n",
        parent_id=root["id"],
    )
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_broken_links", {"under": root["slug"]})

    assert _broken(result) == {
        (source["slug"], "noSuchA"), (source["slug"], "noSuchB"), (source["slug"], "noSuchC"),
    }
    assert {link["source_title"] for link in result["structuredContent"]["links"]} == {"Source"}


@pytest.mark.asyncio
async def test_find_broken_links_treats_trashed_and_unreadable_targets_as_missing(auth_client, db):
    root = await _create_page(auth_client, "Root")
    trashed = await _create_page(auth_client, "Trashed")
    assert (await auth_client.delete(f"/api/pages/{trashed['slug']}")).status_code == 200
    hidden = await _hidden_page(db, "mcp_broken_owner", "Hidden")
    source = await _create_page(
        auth_client, "Source", f"[[{trashed['slug']}]] [[{hidden['slug']}]]", parent_id=root["id"]
    )
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_broken_links", {"under": root["slug"]})

    assert _broken(result) == {(source["slug"], trashed["slug"]), (source["slug"], hidden["slug"])}


@pytest.mark.asyncio
async def test_find_broken_links_skips_pages_the_caller_cannot_read(auth_client, db):
    hidden = await _hidden_page(db, "mcp_broken_source_owner", "Hidden source", "[[noSuchPage]]")
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "find_broken_links", {})

    assert hidden["slug"] not in {source for source, _ in _broken(result)}


async def _tags_of(client: AsyncClient, slug: str) -> list[str]:
    return [t["name"] for t in (await client.get(f"/api/pages/{slug}/tags")).json()]


@pytest.mark.asyncio
async def test_read_page_includes_the_page_tags(auth_client):
    page = await _create_page(auth_client, "Tagged")
    for name in ("ops", "infra"):
        assert (await auth_client.post(f"/api/pages/{page['slug']}/tags", json={"name": name})).status_code == 200
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "read_page", {"slug": page["slug"]})

    assert result["structuredContent"]["tags"] == ["infra", "ops"]


@pytest.mark.asyncio
async def test_set_page_tags_replaces_the_whole_tag_set(auth_client):
    page = await _create_page(auth_client, "Tagged")
    for name in ("stale-tag-x", "kept"):
        await auth_client.post(f"/api/pages/{page['slug']}/tags", json={"name": name})
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "set_page_tags", {"slug": page["slug"], "tags": ["kept", " added ", "added"]}
        )

    assert not result.get("isError"), result
    assert result["structuredContent"]["tags"] == ["added", "kept"]
    assert await _tags_of(auth_client, page["slug"]) == ["added", "kept"]
    all_tags = {t["name"] for t in (await auth_client.get("/api/tags")).json()}
    assert "stale-tag-x" not in all_tags


@pytest.mark.asyncio
async def test_set_page_tags_with_an_empty_list_removes_every_tag(auth_client):
    page = await _create_page(auth_client, "Tagged")
    await auth_client.post(f"/api/pages/{page['slug']}/tags", json={"name": "ops"})
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        await _call_tool(mc, "set_page_tags", {"slug": page["slug"], "tags": []})

    assert await _tags_of(auth_client, page["slug"]) == []


@pytest.mark.asyncio
async def test_set_page_tags_rejects_a_blank_name_and_keeps_the_old_tags(auth_client):
    page = await _create_page(auth_client, "Tagged")
    await auth_client.post(f"/api/pages/{page['slug']}/tags", json={"name": "ops"})
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "set_page_tags", {"slug": page["slug"], "tags": ["new", "  "]})

    assert "Tag name required" in _error_text(result)
    assert await _tags_of(auth_client, page["slug"]) == ["ops"]


async def _read_only_grant(db, page: dict, owner_name: str) -> None:
    await _restrict_to(db, page["id"], await _user_id(db, owner_name))
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'read')",
        (page["id"], await _user_id(db, "testuser")),
    )
    await db.commit()
    from app.services.acl import invalidate_readable_cache
    invalidate_readable_cache()


@pytest.mark.asyncio
async def test_structure_tools_need_write_access_to_the_page(auth_client, db):
    async with await _other_user_client(db, "mcp_structure_owner") as owner:
        page = await _create_page(owner, "Read only for me")
        assert (await owner.post(f"/api/pages/{page['slug']}/tags", json={"name": "ops"})).status_code == 200
    await _read_only_grant(db, page, "mcp_structure_owner")

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        tagged = await _call_tool(mc, "set_page_tags", {"slug": page["slug"], "tags": []})
        moved = await _call_tool(mc, "move_page", {"slug": page["slug"], "parent_slug": None, "sort_order": 9})

    assert "write permission" in _error_text(tagged)
    assert "write permission" in _error_text(moved)
    async with await _other_user_client(db, "mcp_structure_owner") as owner:
        assert await _tags_of(owner, page["slug"]) == ["ops"]
        assert (await owner.get(f"/api/pages/{page['slug']}")).json()["sort_order"] != 9


@pytest.mark.asyncio
async def test_read_scoped_token_cannot_use_structure_tools(auth_client):
    page = await _create_page(auth_client, "Mine")
    await auth_client.post(f"/api/pages/{page['slug']}/tags", json={"name": "ops"})
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        tagged = await _call_tool(mc, "set_page_tags", {"slug": page["slug"], "tags": []})
        moved = await _call_tool(mc, "move_page", {"slug": page["slug"], "parent_slug": None, "sort_order": 9})

    assert "read-only" in _error_text(tagged)
    assert "read-only" in _error_text(moved)
    assert await _tags_of(auth_client, page["slug"]) == ["ops"]
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).json()["sort_order"] != 9


@pytest.mark.asyncio
async def test_move_page_puts_a_page_under_another_parent(auth_client):
    old_parent = await _create_page(auth_client, "Old parent")
    new_parent = await _create_page(auth_client, "New parent")
    page = await _create_page(auth_client, "Mover", parent_id=old_parent["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "move_page", {"slug": page["slug"], "parent_slug": new_parent["slug"], "sort_order": 3}
        )

    assert not result.get("isError"), result
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["parent_id"] == new_parent["id"]
    assert got["sort_order"] == 3


@pytest.mark.asyncio
async def test_move_page_with_null_parent_moves_to_the_top_level(auth_client):
    parent = await _create_page(auth_client, "Parent")
    page = await _create_page(auth_client, "Mover", parent_id=parent["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        await _call_tool(mc, "move_page", {"slug": page["slug"], "parent_slug": None})

    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["parent_id"] is None


@pytest.mark.asyncio
async def test_move_page_refuses_a_parent_inside_its_own_subtree(auth_client):
    page = await _create_page(auth_client, "Mover")
    child = await _create_page(auth_client, "Child", parent_id=page["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "move_page", {"slug": page["slug"], "parent_slug": child["slug"]})

    assert "cycle" in _error_text(result)
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).json()["parent_id"] is None


@pytest.mark.asyncio
async def test_move_page_under_a_parent_without_write_access_fails(auth_client, db):
    async with await _other_user_client(db, "mcp_move_owner") as owner:
        parent = await _create_page(owner, "Owner space")
    await _read_only_grant(db, parent, "mcp_move_owner")
    page = await _create_page(auth_client, "Mover")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "move_page", {"slug": page["slug"], "parent_slug": parent["slug"]})

    assert "permission to move pages under this parent" in _error_text(result)
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).json()["parent_id"] is None


@pytest.mark.asyncio
async def test_move_page_cannot_carry_someone_elses_page_into_a_restricted_page(auth_client, auth_user, db):
    async with await _other_user_client(db, "mcp_rescope_victim") as victim:
        victim_page = await _create_page(victim, "Victim page")
    trap = await _create_page(auth_client, "Trap")
    rows = [{"principal_type": "user", "principal_id": auth_user["user"]["id"], "permission": "manage"}]
    assert (await auth_client.put(f"/api/pages/{trap['slug']}/acl", json={"rows": rows})).status_code == 200
    box = await _create_page(auth_client, "Box")
    moved = await auth_client.patch(f"/api/pages/{victim_page['slug']}/move", json={"parent_id": box["id"]})
    assert moved.status_code == 200
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "move_page", {"slug": box["slug"], "parent_slug": trap["slug"]})

    assert "Victim page (mcp_rescope_victim)" in _error_text(result)
    assert (await auth_client.get(f"/api/pages/{box['slug']}")).json()["parent_id"] is None


async def _page_with_history(client: AsyncClient) -> dict:
    page = await _create_page(client, "First title", "one")
    for version, (title, body) in enumerate((("Second title", "two"), ("Third title", "three")), start=1):
        r = await client.put(
            f"/api/pages/{page['slug']}",
            json={"title": title, "content_md": body, "base_version": version},
        )
        assert r.status_code == 200, r.text
    return page


@pytest.mark.asyncio
async def test_list_page_versions_lists_earlier_versions_newest_first(auth_client):
    page = await _page_with_history(auth_client)
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_page_versions", {"slug": page["slug"]})

    assert not result.get("isError"), result
    body = result["structuredContent"]
    assert body["current_version"] == 3
    assert body["total"] == 2
    assert [(v["version"], v["title"]) for v in body["versions"]] == [(2, "Second title"), (1, "First title")]
    assert {v["replaced_by"] for v in body["versions"]} == {"testuser"}
    assert all(v["replaced_at"] for v in body["versions"])


@pytest.mark.asyncio
async def test_list_page_versions_pages_through_history(auth_client):
    page = await _page_with_history(auth_client)
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_page_versions", {"slug": page["slug"], "page": 2, "per_page": 1})

    assert [v["version"] for v in result["structuredContent"]["versions"]] == [1]


@pytest.mark.asyncio
async def test_read_page_version_returns_that_version_content(auth_client):
    page = await _page_with_history(auth_client)
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "read_page_version", {"slug": page["slug"], "version": 1})
        missing = await _call_tool(mc, "read_page_version", {"slug": page["slug"], "version": 3})

    assert result["structuredContent"] == {
        "slug": page["slug"], "version": 1, "title": "First title", "content_md": "one",
    }
    assert "Version not found" in _error_text(missing)


@pytest.mark.asyncio
async def test_version_tools_report_an_unreadable_page_like_read_page(auth_client, db):
    hidden = await _hidden_page(db, "mcp_versions_owner", "Private", "x")
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        read = await _call_tool(mc, "read_page", {"slug": hidden["slug"]})
        listed = await _call_tool(mc, "list_page_versions", {"slug": hidden["slug"]})
        version = await _call_tool(mc, "read_page_version", {"slug": hidden["slug"], "version": 1})

    assert _error_detail(listed) == _error_detail(version) == _error_detail(read)


async def _root_token(client: AsyncClient, root_slug: str) -> str:
    r = await client.post(
        "/api/auth/tokens", json={"name": "agent", "scope": "write", "root_slug": root_slug}
    )
    assert r.status_code == 201, r.text
    return r.json()["token"]


@pytest.mark.asyncio
async def test_delete_page_moves_the_page_and_its_subpages_to_the_trash(auth_client):
    page = await _create_page(auth_client, "Old runbook")
    child = await _create_page(auth_client, "Old step", parent_id=page["id"])
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "delete_page", {"slug": page["slug"]})

    assert not result.get("isError"), result
    assert result["structuredContent"] == {"slug": page["slug"], "title": "Old runbook"}
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).status_code == 404
    assert (await auth_client.get(f"/api/pages/{child['slug']}")).status_code == 404
    trashed = [p["slug"] for p in (await auth_client.get("/api/trash")).json()["items"]]
    assert page["slug"] in trashed


@pytest.mark.asyncio
async def test_delete_page_is_refused_for_a_page_someone_else_created(auth_client, db):
    async with await _other_user_client(db, "mcp_delete_owner") as owner:
        page = await _create_page(owner, "Shared page")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "delete_page", {"slug": page["slug"]})

    assert "Only the page creator" in _error_text(result)
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).status_code == 200


@pytest.mark.asyncio
async def test_read_scoped_token_cannot_delete_or_revert(auth_client):
    page = await _create_page(auth_client, "Keep me", "v1")
    await auth_client.put(
        f"/api/pages/{page['slug']}", json={"content_md": "v2", "base_version": page["version"]}
    )
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        deleted = await _call_tool(mc, "delete_page", {"slug": page["slug"]})
        reverted = await _call_tool(
            mc, "revert_page", {"slug": page["slug"], "version": 1, "base_version": 2}
        )

    assert "read-only" in _error_text(deleted)
    assert "read-only" in _error_text(reverted)
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert got["content_md"] == "v2"


@pytest.mark.asyncio
async def test_revert_page_restores_an_earlier_version_as_a_new_version(auth_client):
    page = await _create_page(auth_client, "Policy", "first draft")
    await auth_client.put(
        f"/api/pages/{page['slug']}",
        json={"title": "Policy v2", "content_md": "bad edit", "base_version": page["version"]},
    )
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "revert_page",
            {"slug": page["slug"], "version": 1, "base_version": page["version"] + 1},
        )

    assert not result.get("isError"), result
    assert result["structuredContent"]["version"] == page["version"] + 2
    got = (await auth_client.get(f"/api/pages/{page['slug']}")).json()
    assert (got["title"], got["content_md"]) == ("Policy", "first draft")
    replaced = (await auth_client.get(f"/api/pages/{page['slug']}/versions/2")).json()
    assert replaced["content_md"] == "bad edit"


@pytest.mark.asyncio
async def test_revert_page_with_stale_version_is_rejected(auth_client):
    page = await _create_page(auth_client, "Busy", "v1")
    await auth_client.put(
        f"/api/pages/{page['slug']}", json={"content_md": "v2", "base_version": page["version"]}
    )
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "revert_page",
            {"slug": page["slug"], "version": 1, "base_version": page["version"]},
        )

    assert f"current version is {page['version'] + 1}" in _error_text(result)
    assert (await auth_client.get(f"/api/pages/{page['slug']}")).json()["content_md"] == "v2"


@pytest.mark.asyncio
async def test_diff_page_versions_compares_a_saved_version_with_the_current_one(auth_client):
    page = await _create_page(auth_client, "Steps", "stop\ndeploy\n")
    await auth_client.put(
        f"/api/pages/{page['slug']}",
        json={"content_md": "stop\nbuild\ndeploy\n", "base_version": page["version"]},
    )
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "diff_page_versions",
            {"slug": page["slug"], "from_version": 1, "to_version": 2},
        )

    assert not result.get("isError"), result
    diff = result["structuredContent"]["diff"]
    assert "+build" in diff
    assert "-deploy" not in diff


@pytest.mark.asyncio
async def test_diff_page_versions_reports_a_missing_version(auth_client):
    page = await _create_page(auth_client, "Fresh", "only")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(
            mc, "diff_page_versions",
            {"slug": page["slug"], "from_version": 5, "to_version": 1},
        )
    assert "Version not found" in _error_text(result)


@pytest.mark.asyncio
async def test_list_tags_counts_only_pages_the_caller_can_read(auth_client, db):
    mine = await _create_page(auth_client, "Mine")
    await auth_client.post(f"/api/pages/{mine['slug']}/tags", json={"name": "list-tags-shared"})
    async with await _other_user_client(db, "mcp_tags_owner") as owner:
        hidden = await _create_page(owner, "Hidden")
        await owner.post(f"/api/pages/{hidden['slug']}/tags", json={"name": "list-tags-shared"})
        await owner.post(f"/api/pages/{hidden['slug']}/tags", json={"name": "list-tags-secret"})
    await _restrict_to(db, hidden["id"], await _user_id(db, "mcp_tags_owner"))

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_tags", {})

    assert not result.get("isError"), result
    counts = {t["name"]: t["page_count"] for t in result["structuredContent"]["tags"]}
    assert counts["list-tags-shared"] == 1
    assert "list-tags-secret" not in counts


@pytest.mark.asyncio
async def test_subtree_token_cannot_delete_or_revert_outside_its_subtree(auth_client):
    root = await _create_page(auth_client, "Agent space")
    outside = await _create_page(auth_client, "Team handbook", "v1")
    await auth_client.put(
        f"/api/pages/{outside['slug']}", json={"content_md": "v2", "base_version": outside["version"]}
    )
    token = await _root_token(auth_client, root["slug"])
    async with _mcp_client(token) as mc:
        reverted = await _call_tool(
            mc, "revert_page", {"slug": outside["slug"], "version": 1, "base_version": 2}
        )
        deleted = await _call_tool(mc, "delete_page", {"slug": outside["slug"]})

    assert "write permission" in _error_text(reverted)
    assert "write permission" in _error_text(deleted)
    got = await auth_client.get(f"/api/pages/{outside['slug']}")
    assert got.json()["content_md"] == "v2"


@pytest.mark.asyncio
async def test_list_comments_returns_threads_with_their_replies(auth_client):
    page = await _create_page(auth_client, "Discussed")
    root = (await auth_client.post(
        f"/api/pages/{page['slug']}/comments",
        json={"content": "Is step 3 still right?", "anchor": {"quote": "step 3"}},
    )).json()
    await auth_client.post(
        f"/api/pages/{page['slug']}/comments", json={"content": "Yes", "parent_id": root["id"]}
    )
    await auth_client.post(f"/api/pages/{page['slug']}/comments/{root['id']}/resolve")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_comments", {"slug": page["slug"]})

    assert not result.get("isError"), result
    listing = result["structuredContent"]
    assert listing["total"] == 2
    first, reply = listing["comments"]
    assert (first["id"], first["content"], first["quote"], first["parent_id"]) == (
        root["id"], "Is step 3 still right?", "step 3", None
    )
    assert first["resolved"] is True
    assert first["author"] == "testuser"
    assert (reply["content"], reply["parent_id"], reply["resolved"]) == ("Yes", root["id"], False)


@pytest.mark.asyncio
async def test_add_comment_posts_a_comment_and_a_reply(auth_client):
    page = await _create_page(auth_client, "Needs review")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        root = await _call_tool(mc, "add_comment", {"slug": page["slug"], "content": "  Outdated?  "})
        reply = await _call_tool(
            mc, "add_comment",
            {"slug": page["slug"], "content": "Fixed", "parent_id": root["structuredContent"]["id"]},
        )

    assert not root.get("isError"), root
    assert not reply.get("isError"), reply
    comments = (await auth_client.get(f"/api/pages/{page['slug']}/comments")).json()["comments"]
    assert [(c["content"], c["parent_id"]) for c in comments] == [
        ("Outdated?", None), ("Fixed", root["structuredContent"]["id"]),
    ]


@pytest.mark.asyncio
async def test_add_comment_rejects_empty_content_and_replies_to_replies(auth_client):
    page = await _create_page(auth_client, "Quiet")
    root = (await auth_client.post(
        f"/api/pages/{page['slug']}/comments", json={"content": "Root"})).json()
    reply = (await auth_client.post(
        f"/api/pages/{page['slug']}/comments", json={"content": "Reply", "parent_id": root["id"]})).json()
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        empty = await _call_tool(mc, "add_comment", {"slug": page["slug"], "content": "   "})
        nested = await _call_tool(
            mc, "add_comment", {"slug": page["slug"], "content": "x", "parent_id": reply["id"]}
        )

    assert "cannot be empty" in _error_text(empty)
    assert "use its first comment" in _error_text(nested)


@pytest.mark.asyncio
async def test_resolve_comment_resolves_and_reopens_a_thread(auth_client):
    page = await _create_page(auth_client, "Open question")
    root = (await auth_client.post(
        f"/api/pages/{page['slug']}/comments", json={"content": "Root"})).json()
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        resolved = await _call_tool(
            mc, "resolve_comment", {"slug": page["slug"], "comment_id": root["id"]}
        )
        listed = (await auth_client.get(f"/api/pages/{page['slug']}/comments")).json()["comments"]
        reopened = await _call_tool(
            mc, "resolve_comment",
            {"slug": page["slug"], "comment_id": root["id"], "resolved": False},
        )

    assert resolved["structuredContent"]["resolved"] is True
    assert listed[0]["resolved_at"] is not None
    assert reopened["structuredContent"]["resolved"] is False
    after = (await auth_client.get(f"/api/pages/{page['slug']}/comments")).json()["comments"]
    assert after[0]["resolved_at"] is None


@pytest.mark.asyncio
async def test_comment_tools_follow_page_permissions_and_token_scope(auth_client, db):
    async with await _other_user_client(db, "mcp_comment_owner") as owner:
        page = await _create_page(owner, "Read only discussion")
        root = (await owner.post(
            f"/api/pages/{page['slug']}/comments", json={"content": "Root"})).json()
    await _read_only_grant(db, page, "mcp_comment_owner")
    hidden = await _hidden_page(db, "mcp_comment_owner", "Secret discussion")
    mine = await _create_page(auth_client, "Mine to discuss")

    write_token = await _api_token(auth_client)
    read_token = await _api_token(auth_client, scope="read")
    async with _mcp_client(write_token) as mc:
        listed = await _call_tool(mc, "list_comments", {"slug": page["slug"]})
        added = await _call_tool(mc, "add_comment", {"slug": page["slug"], "content": "hi"})
        resolved = await _call_tool(
            mc, "resolve_comment", {"slug": page["slug"], "comment_id": root["id"]}
        )
        unreadable = await _call_tool(mc, "list_comments", {"slug": hidden["slug"]})
    async with _mcp_client(read_token) as mc:
        read_only = await _call_tool(mc, "add_comment", {"slug": mine["slug"], "content": "hi"})

    assert not listed.get("isError"), listed
    assert "write permission" in _error_text(added)
    assert "write permission" in _error_text(resolved)
    assert "Page not found" in _error_text(unreadable)
    assert "read-only" in _error_text(read_only)


async def _enable_review(client: AsyncClient, db, page: dict, overdue_days: int | None = None):
    r = await client.put(f"/api/pages/{page['slug']}/review", json={"interval_days": 5})
    assert r.status_code == 200, r.text
    if overdue_days is not None:
        await db.execute(
            "UPDATE page_reviews SET reviewed_at = datetime('now', ?) WHERE page_id = ?",
            (f"-{5 + overdue_days} days", page["id"]),
        )
        await db.commit()


@pytest.mark.asyncio
async def test_list_due_reviews_lists_only_pages_that_are_due(auth_client, db):
    due = await _create_page(auth_client, "Stale runbook")
    fresh = await _create_page(auth_client, "Fresh runbook")
    await _enable_review(auth_client, db, due, overdue_days=2)
    await _enable_review(auth_client, db, fresh)
    hidden = await _hidden_page(db, "mcp_review_owner", "Secret runbook")
    async with await _other_user_client(db, "mcp_review_owner") as owner:
        await _enable_review(owner, db, hidden, overdue_days=2)

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_due_reviews", {})

    assert not result.get("isError"), result
    items = {i["slug"]: i for i in result["structuredContent"]["pages"]}
    assert due["slug"] in items
    assert items[due["slug"]]["status"] == "overdue"
    assert items[due["slug"]]["days_left"] <= -2
    assert fresh["slug"] not in items
    assert hidden["slug"] not in items


@pytest.mark.asyncio
async def test_list_due_reviews_mine_keeps_pages_the_caller_owns(auth_client, db):
    me = await _user_id(db, "testuser")
    owned = await _create_page(auth_client, "Owned review")
    other = await _create_page(auth_client, "Someone else's review")
    for page, owner_id in ((owned, me), (other, None)):
        r = await auth_client.put(
            f"/api/pages/{page['slug']}/review", json={"owner_id": owner_id, "interval_days": 5}
        )
        assert r.status_code == 200, r.text
        await db.execute(
            "UPDATE page_reviews SET reviewed_at = datetime('now', '-9 days') WHERE page_id = ?",
            (page["id"],),
        )
    await db.commit()

    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "list_due_reviews", {"mine": True})

    slugs = [i["slug"] for i in result["structuredContent"]["pages"]]
    assert owned["slug"] in slugs
    assert other["slug"] not in slugs


@pytest.mark.asyncio
async def test_verify_page_starts_a_new_review_cycle(auth_client, db):
    page = await _create_page(auth_client, "Checked runbook")
    await _enable_review(auth_client, db, page, overdue_days=3)
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _call_tool(mc, "verify_page", {"slug": page["slug"]})
        due = await _call_tool(mc, "list_due_reviews", {})

    assert not result.get("isError"), result
    assert result["structuredContent"]["status"] == "ok"
    assert result["structuredContent"]["days_left"] == 5
    assert page["slug"] not in [i["slug"] for i in due["structuredContent"]["pages"]]


@pytest.mark.asyncio
async def test_verify_page_needs_review_enabled_and_write_access(auth_client, db):
    plain = await _create_page(auth_client, "No review")
    async with await _other_user_client(db, "mcp_verify_owner") as owner:
        locked = await _create_page(owner, "Their review")
        await _enable_review(owner, db, locked, overdue_days=1)
    await _read_only_grant(db, locked, "mcp_verify_owner")
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        not_enabled = await _call_tool(mc, "verify_page", {"slug": plain["slug"]})
        no_write = await _call_tool(mc, "verify_page", {"slug": locked["slug"]})

    assert "Review is not enabled" in _error_text(not_enabled)
    assert "write permission" in _error_text(no_write)


@pytest.mark.asyncio
async def test_subtree_token_cannot_comment_or_verify_outside_its_subtree(auth_client, db):
    root = await _create_page(auth_client, "Agent space")
    inside = await _create_page(auth_client, "Agent notes", parent_id=root["id"])
    outside = await _create_page(auth_client, "Team handbook")
    await _enable_review(auth_client, db, outside, overdue_days=1)
    token = await _root_token(auth_client, root["slug"])
    async with _mcp_client(token) as mc:
        commented_inside = await _call_tool(mc, "add_comment", {"slug": inside["slug"], "content": "ok"})
        commented = await _call_tool(mc, "add_comment", {"slug": outside["slug"], "content": "hi"})
        verified = await _call_tool(mc, "verify_page", {"slug": outside["slug"]})

    assert not commented_inside.get("isError"), commented_inside
    assert "write permission" in _error_text(commented)
    assert "write permission" in _error_text(verified)


_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06"
    b"\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xcf\xc0\xf0\x1f\x00"
    b"\x05\x00\x01\xff\x89\x99=\x1d\x00\x00\x00\x00IEND\xaeB`\x82"
)
_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


async def _upload(mc: AsyncClient, filename: str, data: bytes) -> dict:
    return await _call_tool(mc, "upload_media", {"filename": filename, "content_base64": _b64(data)})


@pytest.mark.asyncio
async def test_upload_media_stores_an_image_and_returns_markdown_to_embed(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _upload(mc, "dot.png", _PNG)

    assert not result.get("isError"), result
    out = result["structuredContent"]
    assert out["filename"].endswith(".png")
    assert out["url"] == f"/api/media/{out['filename']}"
    assert out["markdown"] == f"![dot.png]({out['url']})"
    served = await auth_client.get(out["url"])
    assert served.status_code == 200
    assert served.content == _PNG


@pytest.mark.asyncio
async def test_upload_media_links_a_non_image_instead_of_embedding_it(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        result = await _upload(mc, "notes.md", b"# Raw notes\n")

    out = result["structuredContent"]
    assert out["filename"].endswith(".md")
    assert out["markdown"] == f"[notes.md]({out['url']})"


@pytest.mark.asyncio
async def test_upload_media_rejects_bad_input(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        unknown = await _upload(mc, "tool.exe", b"MZ")
        not_base64 = await _call_tool(
            mc, "upload_media", {"filename": "a.png", "content_base64": "not base64!"}
        )
        mislabelled = await _upload(mc, "fake.png", b"%PDF-1.4 hello")
        scripted = await _upload(mc, "x.svg", b'<svg onload="alert(1)"></svg>')
        too_big = await _upload(mc, "big.txt", b"a" * (1024 * 1024 + 1))

    assert "Unsupported file type" in _error_text(unknown)
    assert "base64" in _error_text(not_base64)
    assert "do not match" in _error_text(mislabelled)
    assert "scripting" in _error_text(scripted)
    assert "1 MB" in _error_text(too_big)


@pytest.mark.asyncio
async def test_read_scoped_token_cannot_upload_media(auth_client):
    token = await _api_token(auth_client, scope="read")
    async with _mcp_client(token) as mc:
        result = await _upload(mc, "dot.png", _PNG)
    assert "read-only" in _error_text(result)


@pytest.mark.asyncio
async def test_subtree_token_can_upload_media(auth_client):
    root = await _create_page(auth_client, "Agent space")
    token = await _root_token(auth_client, root["slug"])
    async with _mcp_client(token) as mc:
        result = await _upload(mc, "dot.png", _PNG)
    assert not result.get("isError"), result


@pytest.mark.asyncio
async def test_read_media_returns_an_image_as_image_content(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        uploaded = (await _upload(mc, "dot.png", _PNG))["structuredContent"]
        result = await _call_tool(mc, "read_media", {"filename": uploaded["filename"]})

    assert not result.get("isError"), result
    image = next(c for c in result["content"] if c["type"] == "image")
    assert image["mimeType"] == "image/png"
    assert base64.b64decode(image["data"]) == _PNG


@pytest.mark.asyncio
async def test_read_media_returns_svg_and_text_as_text(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        svg = (await _upload(mc, "diagram.svg", _SVG))["structuredContent"]
        note = (await _upload(mc, "note.txt", "部署筆記".encode()))["structuredContent"]
        svg_read = await _call_tool(mc, "read_media", {"filename": svg["filename"]})
        note_read = await _call_tool(mc, "read_media", {"filename": note["filename"]})

    assert svg_read["content"][-1] == {"type": "text", "text": _SVG.decode()}
    assert note_read["content"][-1] == {"type": "text", "text": "部署筆記"}


@pytest.mark.asyncio
async def test_read_media_returns_a_pdf_as_an_embedded_file(auth_client):
    pdf = b"%PDF-1.4\n%%EOF\n"
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        uploaded = (await _upload(mc, "spec.pdf", pdf))["structuredContent"]
        result = await _call_tool(mc, "read_media", {"filename": uploaded["filename"]})

    resource = next(c for c in result["content"] if c["type"] == "resource")["resource"]
    assert resource["mimeType"] == "application/pdf"
    assert base64.b64decode(resource["blob"]) == pdf


@pytest.mark.asyncio
async def test_read_media_follows_media_permissions(auth_client, db):
    async with await _other_user_client(db, "mcp_media_owner") as owner:
        up = await owner.post(
            "/api/media/upload", files={"file": ("secret.png", _PNG, "image/png")}
        )
        assert up.status_code == 201, up.text
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        orphan = await _call_tool(mc, "read_media", {"filename": up.json()["filename"]})
        missing = await _call_tool(mc, "read_media", {"filename": "nope.png"})
        traversal = await _call_tool(mc, "read_media", {"filename": "../just-wiki.db"})

    assert "File not found" in _error_text(orphan)
    assert "File not found" in _error_text(missing)
    _error_text(traversal)


@pytest.mark.asyncio
async def test_read_media_refuses_files_over_the_read_limit(auth_client, monkeypatch):
    from app import mcp_server

    monkeypatch.setattr(mcp_server, "MAX_READ_MEDIA_BYTES", 10)
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        uploaded = (await _upload(mc, "long.txt", b"a" * 11))["structuredContent"]
        result = await _call_tool(mc, "read_media", {"filename": uploaded["filename"]})

    assert "too large" in _error_text(result)


# ── 部落格與別名網址 ──


@pytest.mark.asyncio
async def test_blog_and_publish_date_can_be_set_and_read(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        created = await _call_tool(mc, "create_page", {"title": "Journal", "is_blog": True})
        assert not created.get("isError"), created
        blog = created["structuredContent"]["slug"]
        post = await _call_tool(mc, "create_page", {
            "title": "Moved post", "parent_slug": blog, "published_at": "2019-05-04T10:00:00",
        })
        assert not post.get("isError"), post
        slug = post["structuredContent"]["slug"]
        read = (await _call_tool(mc, "read_page", {"slug": slug}))["structuredContent"]
        assert read["published_at"].startswith("2019-05-04")
        assert (await _call_tool(mc, "read_page", {"slug": blog}))["structuredContent"]["is_blog"] is True

        changed = await _call_tool(mc, "set_publish_date", {"slug": slug, "published_at": "2018-01-01"})
        assert not changed.get("isError"), changed
        cleared = await _call_tool(mc, "set_publish_date", {"slug": slug, "published_at": None})
        assert not cleared.get("isError"), cleared
        assert (await _call_tool(mc, "read_page", {"slug": slug}))["structuredContent"]["published_at"] is None
        unset = await _call_tool(mc, "set_blog", {"slug": blog, "is_blog": False})
        assert not unset.get("isError"), unset

    assert (await auth_client.get(f"/api/pages/{blog}")).json()["is_blog"] is False


@pytest.mark.asyncio
async def test_aliases_can_be_listed_added_and_removed(auth_client, db):
    page = await _create_page(auth_client, "Alias target")
    token = await _api_token(auth_client)
    try:
        async with _mcp_client(token) as mc:
            added = await _call_tool(mc, "add_page_alias", {"slug": page["slug"], "path": "/2021/03/old-post.html"})
            assert not added.get("isError"), added
            listed = await _call_tool(mc, "list_page_aliases", {"slug": page["slug"]})
            assert listed["structuredContent"]["aliases"] == ["/2021/03/old-post.html"]
            refused = await _call_tool(mc, "add_page_alias", {"slug": page["slug"], "path": "/search"})
            assert refused.get("isError")
            removed = await _call_tool(mc, "remove_page_alias", {"slug": page["slug"], "path": "/2021/03/old-post.html"})
            assert not removed.get("isError"), removed
            assert (await _call_tool(mc, "list_page_aliases", {"slug": page["slug"]}))["structuredContent"]["aliases"] == []
    finally:
        await db.execute("DELETE FROM page_redirects")
        await db.commit()
