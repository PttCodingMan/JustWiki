"""Regression tests for the 1.0 security review: sign-in, account linking and
session lifetime."""
import time
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password, revoke_sessions
from app.config import settings
from app.database import write_transaction
from app.main import app
from app.services.ldap_auth import LdapError, LdapUser, provision_ldap_user
from app.services.oidc import (
    OAuthAccessError,
    UserInfo,
    _fetch_oidc_userinfo,
    authenticate_and_provision,
    check_access_gates,
)

PASSWORD = "Review-Pass-12345"


def _info(**kwargs) -> UserInfo:
    base = dict(provider="google", subject=f"sub-{uuid.uuid4().hex[:8]}", email="x@example.com",
                email_verified=True, display_name="X", groups=[])
    base.update(kwargs)
    return UserInfo(**base)


@pytest.fixture
def signup_open(monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAIL_DOMAINS", "")
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAILS", "")
    monkeypatch.setattr(settings, "OIDC_REQUIRED_GROUPS", "")
    monkeypatch.setattr(settings, "OIDC_DEFAULT_ROLE", "editor")


def _client(base_url="http://test", **headers) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url=base_url, headers=headers)


async def _local_user(db, role="editor") -> dict:
    name = f"rev-{uuid.uuid4().hex[:8]}"
    cur = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
        (name, hash_password(PASSWORD), role),
    )
    await db.commit()
    return {"id": cur.lastrowid, "username": name, "role": role}


# ── Account linking ────────────────────────────────────────────────────────


async def test_ldap_login_does_not_take_over_an_account_signed_up_through_oidc(db, monkeypatch, signup_open):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", False)
    monkeypatch.setattr(settings, "LDAP_ADMIN_GROUPS", "")
    name = f"jsmith{uuid.uuid4().hex[:6]}"
    oidc_user = await authenticate_and_provision(_info(email=f"{name}@example.org"))
    assert oidc_user["username"] == name

    with pytest.raises(LdapError):
        await provision_ldap_user(db, LdapUser(
            dn=f"uid={name},ou=people,dc=corp", username=name,
            email=f"{name}@corp.test", display_name="J", groups=[],
        ))


async def test_allowlist_gates_require_a_verified_email(monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAIL_DOMAINS", "corp.test")
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAILS", "")
    monkeypatch.setattr(settings, "OIDC_REQUIRED_GROUPS", "")
    with pytest.raises(OAuthAccessError):
        check_access_gates(_info(email="ceo@corp.test", email_verified=False))
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAIL_DOMAINS", "")
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAILS", "ceo@corp.test")
    with pytest.raises(OAuthAccessError):
        check_access_gates(_info(email="ceo@corp.test", email_verified=False))


async def test_unverified_signup_email_never_becomes_a_link_target(db, signup_open):
    email = f"boss-{uuid.uuid4().hex[:6]}@corp.test"
    squatter = await authenticate_and_provision(
        _info(provider="generic", email=email, email_verified=False))
    rows = await db.execute_fetchall("SELECT email_trusted FROM users WHERE id = ?", (squatter["id"],))
    assert rows[0]["email_trusted"] == 0

    with pytest.raises(OAuthAccessError):
        await authenticate_and_provision(_info(provider="google", email=email, email_verified=True))


def test_email_verified_claim_must_be_a_real_boolean():
    for claim in ("false", "true", 1, "yes"):
        info = _fetch_oidc_userinfo("generic", {"userinfo": {
            "sub": "s1", "email": "victim@corp.test", "email_verified": claim}})
        assert info.email_verified is False, claim
    info = _fetch_oidc_userinfo("generic", {"userinfo": {
        "sub": "s1", "email": "victim@corp.test", "email_verified": True}})
    assert info.email_verified is True


# ── Session lifetime ───────────────────────────────────────────────────────


async def test_revocation_also_kills_a_token_minted_in_the_same_second(db):
    user = await _local_user(db)
    # 從整秒的開頭開始，讓簽發與撤銷落在同一秒
    while time.time() % 1 > 0.3:
        time.sleep(0.01)
    stolen = create_token(user["id"], user["username"], user["role"])
    async with write_transaction(db):
        await revoke_sessions(db, user["id"])
    async with _client(Authorization=f"Bearer {stolen}") as c:
        assert (await c.get("/api/auth/me")).status_code == 401


async def test_password_change_keeps_the_changing_browser_signed_in(db):
    user = await _local_user(db)
    async with _client(base_url="http://localhost", Origin="http://localhost") as c:
        login = await c.post("/api/auth/login", json={"username": user["username"], "password": PASSWORD})
        assert login.status_code == 200
        r = await c.put("/api/auth/password", json={"old_password": PASSWORD, "new_password": PASSWORD + "x"})
        assert r.status_code == 200
        assert (await c.get("/api/auth/me")).status_code == 200


async def _api_token_for(user: dict) -> str:
    async with _client(Authorization=f"Bearer {create_token(user['id'], user['username'], user['role'])}") as c:
        r = await c.post("/api/auth/tokens", json={"name": "stolen", "expires_in_days": 0, "scope": "write"})
        assert r.status_code == 201, r.text
        return r.json()["token"]


async def _token_works(token: str) -> bool:
    async with _client(Authorization=f"Bearer {token}") as c:
        return (await c.get("/api/auth/me")).status_code == 200


async def test_admin_password_reset_revokes_api_tokens(db, admin_client):
    user = await _local_user(db)
    token = await _api_token_for(user)
    r = await admin_client.put(f"/api/users/{user['id']}", json={"password": PASSWORD + "-reset"})
    assert r.status_code == 200, r.text
    assert not await _token_works(token)


async def test_suspension_revokes_api_tokens_for_good(db, admin_client):
    user = await _local_user(db)
    token = await _api_token_for(user)
    assert (await admin_client.put(f"/api/users/{user['id']}", json={"is_active": False})).status_code == 200
    assert (await admin_client.put(f"/api/users/{user['id']}", json={"is_active": True})).status_code == 200
    assert not await _token_works(token)


async def test_own_password_change_revokes_api_tokens(db):
    user = await _local_user(db)
    token = await _api_token_for(user)
    async with _client(Authorization=f"Bearer {create_token(user['id'], user['username'], user['role'])}") as c:
        r = await c.put("/api/auth/password", json={"old_password": PASSWORD, "new_password": PASSWORD + "x"})
        assert r.status_code == 200
    assert not await _token_works(token)


async def test_session_token_does_not_carry_over_to_a_different_account_with_the_same_id(db):
    """A restore rolls the id counter back, so a new account can get the id of
    one that only existed after the backup; that account's old JWT must not
    sign in as the new one."""
    user = await _local_user(db)
    stale = create_token(user["id"], user["username"], user["role"])
    await db.execute("UPDATE users SET username = ? WHERE id = ?", (f"new-{user['username']}", user["id"]))
    await db.commit()
    async with _client(Authorization=f"Bearer {stale}") as c:
        assert (await c.get("/api/auth/me")).status_code == 401


async def test_stale_session_rejected_after_restore_reissues_its_user_id(db, admin_client):
    snapshot = await admin_client.get("/api/backup")
    assert snapshot.status_code == 200
    after_backup = await _local_user(db)
    stale = create_token(after_backup["id"], after_backup["username"], after_backup["role"])

    r = await admin_client.post("/api/backup/restore",
                                files={"file": ("backup.zip", snapshot.content, "application/zip")})
    assert r.status_code == 200, r.text
    r = await admin_client.post("/api/users", json={
        "username": f"newadmin-{uuid.uuid4().hex[:6]}", "password": PASSWORD, "role": "admin"})
    assert r.status_code in (200, 201), r.text
    assert r.json()["id"] == after_backup["id"]

    async with _client(Authorization=f"Bearer {stale}") as c:
        assert (await c.get("/api/auth/me")).status_code == 401


async def test_a_second_session_cookie_planted_beside_yours_is_not_used(db):
    victim, attacker = await _local_user(db), await _local_user(db)
    own = create_token(victim["id"], victim["username"], victim["role"])
    planted = create_token(attacker["id"], attacker["username"], attacker["role"])
    async with _client() as c:
        r = await c.get("/api/auth/me", headers={"Cookie": f"token={own}; token={planted}"})
    assert not (r.status_code == 200 and r.json()["username"] == attacker["username"])
