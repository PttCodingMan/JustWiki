"""Tests for page thanks: a reader thanks the page's author, who gets notified."""
import io
import sqlite3
import tempfile
import zipfile

import pytest
from httpx import AsyncClient, ASGITransport

from app.auth import create_token, hash_password
from app.config import settings
from app.main import app


async def _make_user(db, username: str, role: str = "editor") -> dict:
    rows = await db.execute_fetchall(
        "SELECT id, username, role FROM users WHERE username = ?", (username,)
    )
    if rows:
        return dict(rows[0])
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
        (username, hash_password("pw"), role),
    )
    await db.commit()
    return {"id": cursor.lastrowid, "username": username, "role": role}


def _client_with(token: str) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )


def _client_for(user: dict) -> AsyncClient:
    return _client_with(create_token(user["id"], user["username"], user["role"]))


async def _create_page(client, title: str = "Thanks Page") -> str:
    res = await client.post("/api/pages", json={"title": title, "content_md": "body"})
    assert res.status_code == 201
    return res.json()["slug"]


async def _thanks_notifications(client, slug: str) -> list[dict]:
    items = (await client.get("/api/notifications")).json()["items"]
    return [i for i in items if i["event"] == "page.thanked" and i["page_slug"] == slug]


@pytest.mark.asyncio
async def test_reader_can_thank_the_author(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        res = await rc.post(f"/api/pages/{slug}/thanks")
        assert res.status_code == 200
        assert (await rc.get(f"/api/pages/{slug}/thanks")).json() == {"thanked_by_me": True}


@pytest.mark.asyncio
async def test_withdrawing_thanks_clears_it(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        res = await rc.delete(f"/api/pages/{slug}/thanks")
        assert res.status_code == 200
        assert (await rc.get(f"/api/pages/{slug}/thanks")).json() == {"thanked_by_me": False}


@pytest.mark.asyncio
async def test_thanking_twice_counts_once(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        await rc.post(f"/api/pages/{slug}/thanks")
    summary = (await auth_client.get(f"/api/pages/{slug}/thanks")).json()
    assert summary["count"] == 1


@pytest.mark.asyncio
async def test_author_cannot_thank_own_page(auth_client):
    slug = await _create_page(auth_client)
    res = await auth_client.post(f"/api/pages/{slug}/thanks")
    assert res.status_code == 400


@pytest.mark.asyncio
async def test_guest_cannot_thank(auth_client, client, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", True)
    slug = await _create_page(auth_client)
    res = await client.post(f"/api/pages/{slug}/thanks")
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_guest_page_detail_has_no_thanks(auth_client, client, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", True)
    slug = await _create_page(auth_client)
    res = await client.get(f"/api/pages/{slug}")
    assert res.status_code == 200
    assert res.json()["thanks"] is None


@pytest.mark.asyncio
async def test_user_without_read_access_cannot_thank(admin_client, admin_user, db):
    slug = await _create_page(admin_client)
    await admin_client.put(f"/api/pages/{slug}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "write"},
    ]})
    outsider = await _make_user(db, "thanks_outsider")
    async with _client_for(outsider) as oc:
        res = await oc.post(f"/api/pages/{slug}/thanks")
    assert res.status_code == 404


@pytest.mark.asyncio
async def test_api_token_cannot_thank(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        token = (await rc.post(
            "/api/auth/tokens", json={"name": "thanks-bot", "scope": "write"}
        )).json()["token"]
    async with _client_with(token) as tc:
        res = await tc.post(f"/api/pages/{slug}/thanks")
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_api_token_cannot_withdraw_thanks(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        token = (await rc.post(
            "/api/auth/tokens", json={"name": "thanks-bot-2", "scope": "write"}
        )).json()["token"]
    async with _client_with(token) as tc:
        res = await tc.delete(f"/api/pages/{slug}/thanks")
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_non_author_cannot_see_who_thanked(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    other = await _make_user(db, "thanks_other")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    async with _client_for(other) as oc:
        summary = (await oc.get(f"/api/pages/{slug}/thanks")).json()
    assert summary == {"thanked_by_me": False}


@pytest.mark.asyncio
async def test_author_sees_who_thanked_and_for_which_version(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    summary = (await auth_client.get(f"/api/pages/{slug}/thanks")).json()
    assert summary["count"] == 1
    [entry] = summary["users"]
    assert entry["username"] == "thanks_reader"
    assert entry["page_version"] == 1


@pytest.mark.asyncio
async def test_page_detail_embeds_thanks_summary(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        page = (await rc.get(f"/api/pages/{slug}")).json()
    assert page["thanks"] == {"thanked_by_me": True}


@pytest.mark.asyncio
async def test_first_thanks_notifies_the_author(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    [note] = await _thanks_notifications(auth_client, slug)
    assert note["actor_name"] == "thanks_reader"
    assert note["read_at"] is None


@pytest.mark.asyncio
async def test_thanks_do_not_fire_webhooks(auth_client, db, monkeypatch):
    from app.services import notifications

    fired = []

    async def _record(db, event, payload):
        fired.append(event)

    monkeypatch.setattr(notifications, "_fire_webhooks", _record)
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    assert "page.thanked" not in fired


@pytest.mark.asyncio
async def test_withdrawing_unread_thanks_removes_the_notification(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        await rc.delete(f"/api/pages/{slug}/thanks")
    assert await _thanks_notifications(auth_client, slug) == []


@pytest.mark.asyncio
async def test_rethanking_after_unread_withdrawal_notifies_again(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        await rc.delete(f"/api/pages/{slug}/thanks")
        await rc.post(f"/api/pages/{slug}/thanks")
    notes = await _thanks_notifications(auth_client, slug)
    assert len(notes) == 1
    assert notes[0]["read_at"] is None


@pytest.mark.asyncio
async def test_withdrawing_read_thanks_keeps_the_notification(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        [note] = await _thanks_notifications(auth_client, slug)
        await auth_client.post(f"/api/notifications/{note['id']}/read")
        await rc.delete(f"/api/pages/{slug}/thanks")
    notes = await _thanks_notifications(auth_client, slug)
    assert [n["id"] for n in notes] == [note["id"]]


@pytest.mark.asyncio
async def test_rethanking_after_read_withdrawal_does_not_notify_again(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        [note] = await _thanks_notifications(auth_client, slug)
        await auth_client.post(f"/api/notifications/{note['id']}/read")
        await rc.delete(f"/api/pages/{slug}/thanks")
        await rc.post(f"/api/pages/{slug}/thanks")
    notes = await _thanks_notifications(auth_client, slug)
    assert [n["id"] for n in notes] == [note["id"]]


@pytest.mark.asyncio
async def test_author_who_cannot_read_the_page_is_not_notified(auth_client, admin_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    await admin_client.put(f"/api/pages/{slug}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": reader["id"], "permission": "read"},
    ]})
    async with _client_for(reader) as rc:
        res = await rc.post(f"/api/pages/{slug}/thanks")
    assert res.status_code == 200
    rows = await db.execute_fetchall(
        "SELECT 1 FROM notifications n JOIN pages p ON p.id = n.page_id "
        "WHERE p.slug = ? AND n.event = 'page.thanked'",
        (slug,),
    )
    assert rows == []


@pytest.mark.asyncio
async def test_thanks_survive_trash_and_restore(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    await auth_client.delete(f"/api/pages/{slug}")
    await auth_client.post(f"/api/trash/{slug}/restore")
    summary = (await auth_client.get(f"/api/pages/{slug}/thanks")).json()
    assert summary["count"] == 1


@pytest.mark.asyncio
async def test_withdrawing_does_not_reveal_whether_a_page_exists(admin_client, admin_user, db):
    slug = await _create_page(admin_client)
    await admin_client.put(f"/api/pages/{slug}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "write"},
    ]})
    outsider = await _make_user(db, "thanks_outsider")
    async with _client_for(outsider) as oc:
        hidden = await oc.delete(f"/api/pages/{slug}/thanks")
        missing = await oc.delete("/api/pages/noSuchPg/thanks")
    assert (hidden.status_code, hidden.json()) == (missing.status_code, missing.json())


@pytest.mark.asyncio
async def test_thanks_can_be_withdrawn_from_a_trashed_page(auth_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
        await auth_client.delete(f"/api/pages/{slug}")
        res = await rc.delete(f"/api/pages/{slug}/thanks")
    assert res.status_code == 200
    rows = await db.execute_fetchall(
        "SELECT 1 FROM page_thanks t JOIN pages p ON p.id = t.page_id WHERE p.slug = ?",
        (slug,),
    )
    assert rows == []


@pytest.mark.asyncio
async def test_backup_includes_thanks(auth_client, admin_client, db):
    slug = await _create_page(auth_client)
    reader = await _make_user(db, "thanks_reader")
    async with _client_for(reader) as rc:
        await rc.post(f"/api/pages/{slug}/thanks")
    res = await admin_client.get("/api/backup")
    with zipfile.ZipFile(io.BytesIO(res.content)) as zf, tempfile.NamedTemporaryFile() as tmp:
        tmp.write(zf.read("just-wiki.db"))
        tmp.flush()
        conn = sqlite3.connect(tmp.name)
        try:
            rows = conn.execute(
                "SELECT 1 FROM page_thanks t JOIN pages p ON p.id = t.page_id "
                "WHERE p.slug = ? AND t.user_id = ?",
                (slug, reader["id"]),
            ).fetchall()
        finally:
            conn.close()
    assert rows == [(1,)]
