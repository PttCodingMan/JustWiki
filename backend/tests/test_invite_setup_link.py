"""One-time setup links for invited accounts (services/password_setup.py).

An invite creates a password-less shell account; without SSO or SMTP the
invitee had no way in. The admin now gets a setup link with the invite.
"""
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token
from app.config import settings
from app.main import app
from app.services import password_setup


def _token(body: dict) -> str:
    path = body["setup_path"]
    assert path.startswith("/setup-password#token=")
    return path.split("#token=", 1)[1]


async def _invite(admin_client, email=None) -> dict:
    # The test DB is shared across tests, so every invite needs its own email.
    email = email or f"setup-{uuid.uuid4().hex[:8]}@example.com"
    res = await admin_client.post("/api/users/invite", json={"email": email, "role": "editor"})
    assert res.status_code == 201
    return res.json()


async def _login(_client, username, password):
    # A fresh client: a successful login sets the session cookie, and the
    # shared client's later cookie-carrying POSTs would then hit the CSRF check.
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        return await c.post("/api/auth/login", json={"username": username, "password": password})


@pytest.mark.asyncio
async def test_invite_returns_link_that_sets_password_once(admin_client, client):
    body = await _invite(admin_client)
    assert body["setup_expires_at"]
    token = _token(body)

    res = await client.post("/api/auth/setup-password", json={"token": token, "password": "s3cret-pass"})
    assert res.status_code == 200
    assert res.json() == {"ok": True, "username": body["username"]}
    assert (await _login(client, body["username"], "s3cret-pass")).status_code == 200

    # Second use of the same link is refused and doesn't change the password.
    again = await client.post("/api/auth/setup-password", json={"token": token, "password": "other-pass-1"})
    assert again.status_code == 400
    assert "already been used" in again.json()["detail"]
    assert (await _login(client, body["username"], "other-pass-1")).status_code == 401


@pytest.mark.asyncio
async def test_setup_link_enforces_password_policy(admin_client, client, db):
    body = await _invite(admin_client)
    res = await client.post("/api/auth/setup-password", json={"token": _token(body), "password": "x"})
    assert res.status_code == 400
    rows = await db.execute_fetchall("SELECT password_hash FROM users WHERE id = ?", (body["id"],))
    assert rows[0]["password_hash"] == "!"


@pytest.mark.asyncio
async def test_expired_or_forged_link_is_refused(admin_client, client):
    body = await _invite(admin_client)
    expired = jwt.encode(
        {"sub": str(body["id"]), "username": body["username"], "gen": 0,
         "aud": "justwiki:password-setup",
         "exp": datetime.now(timezone.utc) - timedelta(seconds=5)},
        password_setup._key(), algorithm="HS256",
    )
    forged = jwt.encode(
        {"sub": str(body["id"]), "username": body["username"], "gen": 0,
         "aud": "justwiki:password-setup",
         "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
        "not-the-key", algorithm="HS256",
    )
    for tok in (expired, forged, "garbage"):
        res = await client.post("/api/auth/setup-password", json={"token": tok, "password": "s3cret-pass"})
        assert res.status_code == 400


@pytest.mark.asyncio
async def test_session_jwt_and_setup_token_are_not_interchangeable(admin_client, admin_user, client):
    body = await _invite(admin_client)
    setup_token = _token(body)
    # A setup token is not a session.
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test",
        headers={"Authorization": f"Bearer {setup_token}"},
    ) as c:
        assert (await c.get("/api/auth/me")).status_code == 401
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", cookies={"token": setup_token},
    ) as c:
        assert (await c.get("/api/auth/me")).status_code == 401
    # A session JWT (even one minted with the plain SECRET_KEY for the
    # invitee) is not a setup token.
    session = create_token(body["id"], body["username"], "editor")
    res = await client.post("/api/auth/setup-password", json={"token": session, "password": "s3cret-pass"})
    assert res.status_code == 400
    plain_key = jwt.encode(
        {"sub": str(body["id"]), "username": body["username"], "gen": 0,
         "aud": "justwiki:password-setup",
         "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
        settings.SECRET_KEY.get_secret_value(), algorithm="HS256",
    )
    res = await client.post("/api/auth/setup-password", json={"token": plain_key, "password": "s3cret-pass"})
    assert res.status_code == 400


@pytest.mark.asyncio
async def test_deactivation_or_reset_kills_the_link(admin_client, client):
    a = await _invite(admin_client)
    await admin_client.put(f"/api/users/{a['id']}", json={"is_active": False})
    res = await client.post("/api/auth/setup-password", json={"token": _token(a), "password": "s3cret-pass"})
    assert res.status_code == 400

    # Reactivating bumps nothing by itself, but deactivation revoked the
    # session generation, so the old link stays dead.
    await admin_client.put(f"/api/users/{a['id']}", json={"is_active": True})
    res = await client.post("/api/auth/setup-password", json={"token": _token(a), "password": "s3cret-pass"})
    assert res.status_code == 400

    # A fresh link works.
    fresh = await admin_client.post(f"/api/users/{a['id']}/setup-link")
    assert fresh.status_code == 200
    res = await client.post("/api/auth/setup-password", json={"token": _token(fresh.json()), "password": "s3cret-pass"})
    assert res.status_code == 200


@pytest.mark.asyncio
async def test_setup_link_endpoint_is_admin_only_and_password_less_only(
    admin_client, auth_client, auth_user, client
):
    body = await _invite(admin_client)
    assert (await auth_client.post(f"/api/users/{body['id']}/setup-link")).status_code == 403
    assert (await client.post(f"/api/users/{body['id']}/setup-link")).status_code == 401
    # An account that already has a password gets no link.
    res = await admin_client.post(f"/api/users/{auth_user['user']['id']}/setup-link")
    assert res.status_code == 400
    assert (await admin_client.post("/api/users/999999/setup-link")).status_code == 404


@pytest.mark.asyncio
async def test_user_list_reports_has_password(admin_client, auth_user):
    body = await _invite(admin_client)
    # The test DB is shared, so the list may span several pages.
    by_id, page = {}, 1
    while True:
        users = (await admin_client.get("/api/users", params={"page": page, "per_page": 200})).json()["users"]
        by_id.update({u["id"]: u for u in users})
        if len(users) < 200:
            break
        page += 1
    assert by_id[body["id"]]["has_password"] == 0
    assert by_id[body["id"]]["can_setup_link"] == 1
    assert by_id[auth_user["user"]["id"]]["has_password"] == 1
    assert by_id[auth_user["user"]["id"]]["can_setup_link"] == 0


@pytest.mark.asyncio
async def test_bad_links_are_refused_before_any_password_hashing(admin_client, client, monkeypatch):
    """The endpoint is unauthenticated: junk must not cost a bcrypt each."""
    from app.routers import auth_router

    body = await _invite(admin_client)
    token = _token(body)
    assert (await client.post(
        "/api/auth/setup-password", json={"token": token, "password": "s3cret-pass"}
    )).status_code == 200

    async def boom(_password):
        raise AssertionError("hashed a password for an unusable link")

    monkeypatch.setattr(auth_router, "hash_password_async", boom)
    expired = jwt.encode(
        {"sub": str(body["id"]), "username": body["username"], "gen": 0,
         "aud": "justwiki:password-setup",
         "exp": datetime.now(timezone.utc) - timedelta(seconds=5)},
        password_setup._key(), algorithm="HS256",
    )
    for tok in ("garbage", expired, token):  # junk, expired, already used
        res = await client.post("/api/auth/setup-password", json={"token": tok, "password": "s3cret-pass"})
        assert res.status_code == 400


async def _setup(client, token, password="s3cret-pass"):
    return await client.post("/api/auth/setup-password", json={"token": token, "password": password})


@pytest.mark.asyncio
async def test_delete_then_restore_does_not_revive_the_link(admin_client, client):
    body = await _invite(admin_client)
    token = _token(body)
    assert (await admin_client.delete(f"/api/users/{body['id']}")).status_code in (200, 204)
    assert (await _setup(client, token)).status_code == 400
    assert (await admin_client.post(f"/api/users/{body['id']}/restore", json={})).status_code == 200
    assert (await _setup(client, token)).status_code == 400


@pytest.mark.asyncio
async def test_new_link_revokes_earlier_ones(admin_client, client):
    body = await _invite(admin_client)
    first = _token(body)
    second = _token((await admin_client.post(f"/api/users/{body['id']}/setup-link")).json())
    assert (await _setup(client, first)).status_code == 400
    assert (await _setup(client, second)).status_code == 200


@pytest.mark.asyncio
async def test_sso_claim_revokes_links_and_blocks_new_ones(admin_client, client, db):
    body = await _invite(admin_client)
    token = _token(body)
    await db.execute(
        "INSERT INTO auth_identities (user_id, provider, subject, email) VALUES (?, 'oidc:test', ?, ?)",
        (body["id"], f"sub-{body['id']}", body["email"]),
    )
    await db.commit()
    assert (await _setup(client, token)).status_code == 400
    res = await admin_client.post(f"/api/users/{body['id']}/setup-link")
    assert res.status_code == 400
    assert "signed in through SSO or LDAP" in res.json()["detail"]


@pytest.mark.asyncio
async def test_no_setup_links_while_ldap_is_enabled(admin_client, client, monkeypatch):
    body = await _invite(admin_client)
    token = _token(body)
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)
    assert (await _setup(client, token)).status_code == 400
    invited = await _invite(admin_client)
    assert "setup_path" not in invited
    res = await admin_client.post(f"/api/users/{invited['id']}/setup-link")
    assert res.status_code == 400
    assert "LDAP" in res.json()["detail"]
