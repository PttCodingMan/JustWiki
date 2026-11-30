"""Remaining auth_router paths: rate-limit internals, logout, profile edits."""
import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.main import app
from app.routers import auth_router


@pytest.fixture(autouse=True)
async def _drop_cov_users(db):
    """Hard-delete the cov-* users each test creates so the shared test DB's
    user count stays flat (tests elsewhere page through /api/users)."""
    rows = await db.execute_fetchall("SELECT COALESCE(MAX(id), 0) AS m FROM users")
    before = rows[0]["m"]
    yield
    await db.execute(
        "DELETE FROM users WHERE id > ? AND username LIKE 'cov-%'", (before,)
    )
    await db.commit()


@pytest.fixture
async def own_client(db):
    """A dedicated editor so profile edits don't leak into shared fixtures."""
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        ("cov-profile-user", hash_password("pw")),
    )
    await db.commit()
    rows = await db.execute_fetchall(
        "SELECT id FROM users WHERE username = 'cov-profile-user'"
    )
    token = create_token(rows[0]["id"], "cov-profile-user", "editor")
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as ac:
        yield ac


def test_rate_limit_blocks_after_max_attempts():
    ip = "203.0.113.50"
    for _ in range(auth_router._RATE_LIMIT_MAX):
        auth_router._check_rate_limit(ip)
    with pytest.raises(HTTPException) as exc:
        auth_router._check_rate_limit(ip)
    assert exc.value.status_code == 429
    # The rejected attempt is not recorded; the bucket stays at the cap.
    assert len(auth_router._login_attempts[ip]) == auth_router._RATE_LIMIT_MAX


def test_rate_limit_prunes_expired_attempts(monkeypatch):
    ip = "203.0.113.51"
    clock = {"t": 1000.0}
    monkeypatch.setattr(auth_router.time, "monotonic", lambda: clock["t"])
    for _ in range(auth_router._RATE_LIMIT_MAX):
        auth_router._check_rate_limit(ip)
    clock["t"] += auth_router._RATE_LIMIT_WINDOW + 1
    auth_router._check_rate_limit(ip)  # old attempts aged out → allowed
    assert auth_router._login_attempts[ip] == [clock["t"]]


def test_rate_limit_evicts_least_recently_touched_ips(monkeypatch):
    monkeypatch.setattr(auth_router, "_MAX_IPS", 2)
    auth_router._check_rate_limit("198.51.100.1")
    auth_router._check_rate_limit("198.51.100.2")
    # Touch .1 again so .2 becomes the oldest.
    auth_router._check_rate_limit("198.51.100.1")
    auth_router._check_rate_limit("198.51.100.3")
    assert list(auth_router._login_attempts) == ["198.51.100.1", "198.51.100.3"]


@pytest.mark.asyncio
async def test_logout_clears_cookie(client):
    res = await client.post("/api/auth/logout")
    assert res.status_code == 200
    assert res.json() == {"ok": True}
    set_cookie = res.headers.get("set-cookie", "")
    assert set_cookie.startswith("token=")
    assert "Max-Age=0" in set_cookie or "expires=" in set_cookie.lower()


@pytest.mark.asyncio
async def test_profile_update_display_name_and_bio(own_client):
    res = await own_client.put(
        "/api/auth/profile", json={"display_name": "Cov Tester", "bio": "hello"}
    )
    assert res.status_code == 200, res.text
    assert res.json()["display_name"] == "Cov Tester"
    assert res.json()["bio"] == "hello"

    got = await own_client.get("/api/auth/profile")
    assert got.json()["display_name"] == "Cov Tester"


@pytest.mark.asyncio
async def test_profile_update_without_fields_is_400(own_client):
    res = await own_client.put("/api/auth/profile", json={})
    assert res.status_code == 400
    assert res.json()["detail"] == "No fields to update"


@pytest.mark.asyncio
async def test_change_password_for_vanished_user_is_400():
    """If the account row disappears between auth and the handler, the
    endpoint answers like a wrong password instead of crashing."""
    body = auth_router.ChangePasswordRequest(
        old_password="whatever", new_password="A-strong-new-passw0rd!"
    )
    with pytest.raises(HTTPException) as exc:
        await auth_router.change_password(body, None, None, user={"id": 987654321})
    assert exc.value.status_code == 400
    assert exc.value.detail == "Current password is incorrect"
