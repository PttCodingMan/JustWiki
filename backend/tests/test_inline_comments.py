"""Inline comments anchored to a quote, one level of replies, and resolving
a whole thread."""
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.main import app

ANCHOR = {"quote": "port 8080", "prefix": "The default ", "suffix": " is used"}


async def _page(client, title="inline comments page"):
    res = await client.post("/api/pages", json={"title": title, "content_md": "The default port 8080 is used."})
    assert res.status_code == 201
    return res.json()["slug"]


async def _comments(client, slug):
    res = await client.get(f"/api/pages/{slug}/comments")
    assert res.status_code == 200
    return {c["id"]: c for c in res.json()["comments"]}


async def _other_editor(db, username):
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        (username, hash_password("pw")),
    )
    await db.commit()
    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,))
    token = create_token(rows[0]["id"], username, "editor")
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )


async def test_inline_comment_keeps_its_anchor(auth_client):
    slug = await _page(auth_client)
    res = await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Should be 8000?", "anchor": ANCHOR})
    assert res.status_code == 201
    body = res.json()
    assert body["anchor"] == ANCHOR
    assert body["parent_id"] is None
    assert body["resolved_at"] is None
    assert (await _comments(auth_client, slug))[body["id"]]["anchor"] == ANCHOR


async def test_page_level_comment_has_no_anchor(auth_client):
    slug = await _page(auth_client)
    res = await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Nice"})
    assert res.json()["anchor"] is None


async def test_anchor_needs_a_quote(auth_client):
    slug = await _page(auth_client)
    res = await auth_client.post(
        f"/api/pages/{slug}/comments",
        json={"content": "x", "anchor": {"quote": "   ", "prefix": "", "suffix": ""}},
    )
    assert res.status_code == 422


async def test_anchor_quote_has_a_length_limit(auth_client):
    slug = await _page(auth_client)
    res = await auth_client.post(
        f"/api/pages/{slug}/comments",
        json={"content": "x", "anchor": {"quote": "a" * 2001, "prefix": "", "suffix": ""}},
    )
    assert res.status_code == 422


async def test_reply_is_attached_to_its_thread(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q", "anchor": ANCHOR})).json()
    res = await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})
    assert res.status_code == 201
    assert res.json()["parent_id"] == root["id"]
    assert res.json()["anchor"] is None


async def test_page_level_comments_take_replies_too(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    res = await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})
    assert res.status_code == 201


async def test_replies_cannot_be_nested(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    reply = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})).json()
    res = await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "B", "parent_id": reply["id"]})
    assert res.status_code == 400


async def test_reply_cannot_carry_an_anchor(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    res = await auth_client.post(
        f"/api/pages/{slug}/comments",
        json={"content": "A", "parent_id": root["id"], "anchor": ANCHOR},
    )
    assert res.status_code == 400


async def test_reply_must_be_on_the_same_page(auth_client):
    first = await _page(auth_client, "inline first")
    second = await _page(auth_client, "inline second")
    root = (await auth_client.post(f"/api/pages/{first}/comments", json={"content": "Q"})).json()
    res = await auth_client.post(f"/api/pages/{second}/comments", json={"content": "A", "parent_id": root["id"]})
    assert res.status_code == 404


async def test_any_editor_can_resolve_and_reopen_a_thread(auth_client, db):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q", "anchor": ANCHOR})).json()
    async with await _other_editor(db, "inline-resolver") as other:
        res = await other.post(f"/api/pages/{slug}/comments/{root['id']}/resolve")
        assert res.status_code == 200
        assert res.json()["resolved_at"] is not None
        assert res.json()["resolved_by_name"] == "inline-resolver"

        res = await other.delete(f"/api/pages/{slug}/comments/{root['id']}/resolve")
        assert res.status_code == 200
        assert res.json()["resolved_at"] is None
        assert res.json()["resolved_by_name"] is None


async def test_only_whole_threads_are_resolved(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    reply = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})).json()
    res = await auth_client.post(f"/api/pages/{slug}/comments/{reply['id']}/resolve")
    assert res.status_code == 400


async def test_viewers_cannot_resolve(auth_client, db):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES ('inline-viewer', ?, 'viewer')",
        (hash_password("pw"),),
    )
    await db.commit()
    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = 'inline-viewer'")
    token = create_token(rows[0]["id"], "inline-viewer", "viewer")
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as viewer:
        res = await viewer.post(f"/api/pages/{slug}/comments/{root['id']}/resolve")
    assert res.status_code == 403


async def test_deleting_a_thread_removes_its_replies(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    reply = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})).json()
    assert (await auth_client.delete(f"/api/pages/{slug}/comments/{root['id']}")).status_code == 204
    remaining = await _comments(auth_client, slug)
    assert root["id"] not in remaining and reply["id"] not in remaining


async def test_deleting_a_reply_keeps_the_thread(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q"})).json()
    reply = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "A", "parent_id": root["id"]})).json()
    assert (await auth_client.delete(f"/api/pages/{slug}/comments/{reply['id']}")).status_code == 204
    remaining = await _comments(auth_client, slug)
    assert root["id"] in remaining and reply["id"] not in remaining


async def test_editing_keeps_the_anchor(auth_client):
    slug = await _page(auth_client)
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q", "anchor": ANCHOR})).json()
    res = await auth_client.put(f"/api/pages/{slug}/comments/{root['id']}", json={"content": "Q2"})
    assert res.json()["anchor"] == ANCHOR


async def test_mentions_in_a_reply_notify(auth_client, db):
    slug = await _page(auth_client)
    async with await _other_editor(db, "inline-mentioned"):
        pass
    root = (await auth_client.post(f"/api/pages/{slug}/comments", json={"content": "Q", "anchor": ANCHOR})).json()
    await auth_client.post(
        f"/api/pages/{slug}/comments",
        json={"content": "ping @inline-mentioned", "parent_id": root["id"]},
    )
    rows = await db.execute_fetchall(
        """SELECT n.event FROM notifications n JOIN users u ON u.id = n.user_id
           WHERE u.username = 'inline-mentioned' AND n.event = 'mention'"""
    )
    assert rows
