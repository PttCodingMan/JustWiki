"""登出要讓這個 session 的 JWT 失效，不只是清掉 cookie（#120）。"""
import secrets
import time
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.config import settings
from app.main import app


@pytest.fixture
async def member(db):
    # 其他測試會改共用帳號的密碼，這裡每個測試各用一個新帳號
    user = {"username": f"logout-{secrets.token_hex(4)}", "role": "editor"}
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        (user["username"], hash_password("logoutpass")),
    )
    await db.commit()
    return {**user, "id": cursor.lastrowid}


async def _login(member) -> str:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as browser:
        res = await browser.post(
            "/api/auth/login", json={"username": member["username"], "password": "logoutpass"}
        )
        assert res.status_code == 200, res.text
        return res.cookies["token"]


def _session_id(token: str) -> str:
    return jwt.decode(token, options={"verify_signature": False})["sid"]


async def _me(token: str, client) -> int:
    res = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    return res.status_code


async def _logout(token: str, client) -> None:
    res = await client.post("/api/auth/logout", cookies={"token": token})
    assert res.status_code == 200


@pytest.mark.asyncio
async def test_token_stops_working_after_logout(client, member):
    token = await _login(member)

    await _logout(token, client)

    assert await _me(token, client) == 401


@pytest.mark.asyncio
async def test_logout_leaves_other_devices_signed_in(client, member):
    laptop = await _login(member)
    phone = await _login(member)

    await _logout(laptop, client)

    assert await _me(phone, client) == 200


@pytest.mark.asyncio
async def test_logout_also_ends_earlier_cookies_of_the_same_session(client, member, admin_client):
    # 有效期跟續期發的不同，兩個 JWT 才不會在同一秒內內容相同
    first = create_token(member["id"], member["username"], member["role"], max_age=600)
    await admin_client.put("/api/settings", json={"session_auto_renew": True})
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as browser:
            renewed = await browser.get("/api/auth/me", cookies={"token": first})
    finally:
        await admin_client.put("/api/settings", json={"session_auto_renew": False})
    latest = renewed.cookies["token"]
    assert latest != first
    assert _session_id(latest) == _session_id(first)

    await _logout(latest, client)

    assert await _me(first, client) == 401


@pytest.mark.asyncio
async def test_session_token_without_session_id_is_rejected(client, member):
    legacy = jwt.encode(
        {
            "sub": str(member["id"]),
            "username": member["username"],
            "role": member["role"],
            "gen": 0,
            "iat": int(time.time()),
            "exp": datetime.now(timezone.utc) + timedelta(hours=1),
        },
        settings.SECRET_KEY.get_secret_value(),
        algorithm="HS256",
    )

    assert await _me(legacy, client) == 401


@pytest.mark.asyncio
async def test_expired_revocations_are_cleared_on_logout(client, member, db):
    await db.execute(
        "INSERT INTO revoked_sessions (session_id, expires_at) VALUES ('old-session', ?)",
        (int(time.time()) - 60,),
    )
    await db.commit()

    await _logout(await _login(member), client)

    rows = await db.execute_fetchall("SELECT session_id FROM revoked_sessions WHERE session_id = 'old-session'")
    assert rows == []
