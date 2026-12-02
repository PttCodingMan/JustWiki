"""伺服器端草稿與「誰正在編輯」。"""
from httpx import AsyncClient, ASGITransport

from app.auth import create_token, hash_password
from app.config import settings
from app.main import app
from app.services import page_presence


async def _make_user(db, username: str, role: str = "editor", display_name: str = "") -> dict:
    rows = await db.execute_fetchall("SELECT id, username, role FROM users WHERE username = ?", (username,))
    if rows:
        return dict(rows[0])
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role, display_name) VALUES (?, ?, ?, ?)",
        (username, hash_password("pw"), role, display_name),
    )
    await db.commit()
    return {"id": cursor.lastrowid, "username": username, "role": role}


def _client_for(user: dict) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {create_token(user['id'], user['username'], user['role'])}"},
    )


async def _create_page(client, title: str = "Draft Page") -> str:
    res = await client.post("/api/pages", json={"title": title, "content_md": "body"})
    assert res.status_code in (200, 201), res.text
    return res.json()["slug"]


DRAFT = {"title": "Draft title", "content_md": "draft body", "base_version": 1}


# ── Drafts ───────────────────────────────────────────────────────────────


async def test_no_draft_is_404(auth_client):
    slug = await _create_page(auth_client)
    assert (await auth_client.get(f"/api/pages/{slug}/draft")).status_code == 404


async def test_save_and_read_back_a_draft(auth_client):
    slug = await _create_page(auth_client)
    res = await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    assert res.status_code == 200
    body = (await auth_client.get(f"/api/pages/{slug}/draft")).json()
    assert body["title"] == "Draft title"
    assert body["content_md"] == "draft body"
    assert body["base_version"] == 1
    assert body["updated_at"]


async def test_saving_again_replaces_the_draft(auth_client):
    slug = await _create_page(auth_client)
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    await auth_client.put(f"/api/pages/{slug}/draft", json={**DRAFT, "content_md": "newer"})
    assert (await auth_client.get(f"/api/pages/{slug}/draft")).json()["content_md"] == "newer"


async def test_deleting_the_draft(auth_client):
    slug = await _create_page(auth_client)
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    assert (await auth_client.delete(f"/api/pages/{slug}/draft")).status_code == 200
    assert (await auth_client.get(f"/api/pages/{slug}/draft")).status_code == 404
    # 沒有草稿時刪除也不算錯
    assert (await auth_client.delete(f"/api/pages/{slug}/draft")).status_code == 200


async def test_drafts_are_private_to_their_author(auth_client, db):
    slug = await _create_page(auth_client)
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    other = await _make_user(db, "draft-other")
    async with _client_for(other) as oc:
        assert (await oc.get(f"/api/pages/{slug}/draft")).status_code == 404
        await oc.put(f"/api/pages/{slug}/draft", json={**DRAFT, "content_md": "other's"})
        await oc.delete(f"/api/pages/{slug}/draft")
    assert (await auth_client.get(f"/api/pages/{slug}/draft")).json()["content_md"] == "draft body"


async def test_drafts_need_write_permission(auth_client, db):
    slug = await _create_page(auth_client)
    viewer = await _make_user(db, "draft-viewer", role="viewer")
    async with _client_for(viewer) as vc:
        assert (await vc.put(f"/api/pages/{slug}/draft", json=DRAFT)).status_code == 403
        assert (await vc.get(f"/api/pages/{slug}/draft")).status_code == 403


async def test_page_response_does_not_expose_drafts(auth_client):
    slug = await _create_page(auth_client)
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    assert "draft body" not in (await auth_client.get(f"/api/pages/{slug}")).text


async def test_deleting_the_page_deletes_its_drafts_and_its_subpages_drafts(auth_client, db):
    slug = await _create_page(auth_client)
    parent_id = (await auth_client.get(f"/api/pages/{slug}")).json()["id"]
    res = await auth_client.post(
        "/api/pages", json={"title": "Child", "content_md": "c", "parent_id": parent_id}
    )
    child = res.json()["slug"]
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    await auth_client.put(f"/api/pages/{child}/draft", json=DRAFT)

    assert (await auth_client.delete(f"/api/pages/{slug}")).status_code == 200

    rows = await db.execute_fetchall(
        "SELECT COUNT(*) AS n FROM page_drafts d JOIN pages p ON p.id = d.page_id "
        "WHERE p.slug IN (?, ?)",
        (slug, child),
    )
    assert rows[0]["n"] == 0


async def test_drafts_untouched_for_30_days_are_dropped(auth_client, db):
    slug = await _create_page(auth_client)
    stale = await _create_page(auth_client, "Stale")
    await auth_client.put(f"/api/pages/{slug}/draft", json=DRAFT)
    await auth_client.put(f"/api/pages/{stale}/draft", json=DRAFT)
    await db.execute(
        "UPDATE page_drafts SET updated_at = datetime('now', '-31 days') "
        "WHERE page_id = (SELECT id FROM pages WHERE slug = ?)",
        (stale,),
    )
    await db.commit()

    assert (await auth_client.get(f"/api/pages/{slug}/draft")).status_code == 200
    assert (await auth_client.get(f"/api/pages/{stale}/draft")).status_code == 404


async def test_guest_cannot_use_drafts(auth_client, client, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", True)
    slug = await _create_page(auth_client)
    assert (await client.get(f"/api/pages/{slug}/draft")).status_code == 401
    assert (await client.put(f"/api/pages/{slug}/draft", json=DRAFT)).status_code == 401


# ── Who is editing ───────────────────────────────────────────────────────


async def test_editing_heartbeat_lists_other_editors_not_yourself(auth_client, db):
    page_presence.reset()
    slug = await _create_page(auth_client)
    other = await _make_user(db, "presence-other", display_name="Other Person")

    res = await auth_client.post(f"/api/pages/{slug}/editing")
    assert res.status_code == 200
    assert res.json()["editors"] == []

    async with _client_for(other) as oc:
        body = (await oc.post(f"/api/pages/{slug}/editing")).json()
    assert [e["username"] for e in body["editors"]] == ["testuser"]

    body = (await auth_client.post(f"/api/pages/{slug}/editing")).json()
    assert len(body["editors"]) == 1
    editor = body["editors"][0]
    assert editor["username"] == "presence-other"
    assert editor["display_name"] == "Other Person"
    assert editor["since"]


async def test_readers_see_who_is_editing(auth_client, db):
    page_presence.reset()
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "presence-reader", role="viewer")
    await auth_client.post(f"/api/pages/{slug}/editing")
    async with _client_for(reader) as rc:
        body = (await rc.get(f"/api/pages/{slug}/editors")).json()
    assert [e["username"] for e in body["editors"]] == ["testuser"]


async def test_leaving_the_editor_clears_it_at_once(auth_client, db):
    page_presence.reset()
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "presence-reader2", role="viewer")
    await auth_client.post(f"/api/pages/{slug}/editing")
    assert (await auth_client.delete(f"/api/pages/{slug}/editing")).status_code == 200
    async with _client_for(reader) as rc:
        assert (await rc.get(f"/api/pages/{slug}/editors")).json()["editors"] == []


async def test_an_editor_without_heartbeats_disappears_after_the_ttl():
    page_presence.reset()
    page_presence.touch(1, 7, now=100.0)
    assert [e.user_id for e in page_presence.editors(1, exclude_user_id=None, now=100.0 + page_presence.TTL_SECONDS - 1)] == [7]
    assert page_presence.editors(1, exclude_user_id=None, now=100.0 + page_presence.TTL_SECONDS + 1) == []


async def test_heartbeats_keep_the_original_start_time():
    page_presence.reset()
    page_presence.touch(1, 7, now=100.0)
    page_presence.touch(1, 7, now=130.0)
    (entry,) = page_presence.editors(1, exclude_user_id=None, now=140.0)
    assert entry.since == 100.0


async def test_viewers_cannot_announce_editing(auth_client, db):
    slug = await _create_page(auth_client)
    viewer = await _make_user(db, "presence-viewer", role="viewer")
    async with _client_for(viewer) as vc:
        assert (await vc.post(f"/api/pages/{slug}/editing")).status_code == 403


async def test_guests_do_not_see_who_is_editing(auth_client, client, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", True)
    slug = await _create_page(auth_client)
    assert (await client.get(f"/api/pages/{slug}/editors")).status_code == 401
