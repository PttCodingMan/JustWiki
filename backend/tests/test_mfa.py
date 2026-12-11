"""TOTP 兩步驟驗證：綁定、兩段式登入、復原碼、管理員重設與強制設定。"""
import itertools
import secrets

import pyotp
import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.config import settings
from app.main import app
from app.services import mfa

ORIGIN = {"Origin": "http://localhost:5173"}
PASSWORD = "mfa-password-1"
_names = itertools.count()


@pytest.fixture
def clock(monkeypatch):
    """固定 TOTP 用的時間，讓測試可以指定驗證碼落在哪個時間區間。"""
    now = {"t": 1_800_000_000.0}
    monkeypatch.setattr(mfa, "now", lambda: now["t"])
    return now


@pytest.fixture(autouse=True)
def generous_login_rate_limit(monkeypatch):
    """多數測試一次會登入好幾輪；限流本身由專門的測試把上限調回來驗證。"""
    from app.routers import auth_router

    monkeypatch.setattr(auth_router, "_RATE_LIMIT_MAX", 1000)


@pytest.fixture
async def set_enforcement(db):
    async def _set(level: str) -> None:
        await db.execute(
            "INSERT INTO site_settings (key, value) VALUES ('mfa_enforcement', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (level,),
        )
        await db.commit()

    yield _set
    await db.execute("DELETE FROM site_settings WHERE key = 'mfa_enforcement'")
    await db.commit()


async def make_user(db, role: str = "editor") -> dict:
    username = f"mfa_user_{next(_names)}_{secrets.token_hex(3)}"
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
        (username, hash_password(PASSWORD), role),
    )
    await db.commit()
    return {"id": cursor.lastrowid, "username": username, "role": role}


def browser() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=ORIGIN)


async def password_login(client: AsyncClient, user: dict):
    return await client.post(
        "/api/auth/login", json={"username": user["username"], "password": PASSWORD}
    )


def code_at(secret: str, t: float, steps_ahead: int = 0) -> str:
    return pyotp.TOTP(secret).at(int(t) + 30 * steps_ahead)


async def enroll(client: AsyncClient, clock) -> tuple[str, list[str]]:
    """以目前登入的瀏覽器綁定驗證器，回傳密鑰與復原碼。"""
    setup = await client.post("/api/auth/mfa/setup")
    assert setup.status_code == 200, setup.text
    secret = setup.json()["secret"]
    enabled = await client.post(
        "/api/auth/mfa/enable", json={"code": code_at(secret, clock["t"])}
    )
    assert enabled.status_code == 200, enabled.text
    return secret, enabled.json()["recovery_codes"]


async def mfa_user(db, clock, role: str = "editor") -> tuple[dict, str, list[str]]:
    """建立一個已啟用 MFA 的使用者，並把時間往後推一格，避開綁定時用掉的驗證碼。"""
    user = await make_user(db, role)
    async with browser() as client:
        assert (await password_login(client, user)).status_code == 200
        secret, codes = await enroll(client, clock)
    clock["t"] += 30
    return user, secret, codes


# ── 綁定與解除 ──


async def test_setup_returns_secret_and_otpauth_uri(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/mfa/setup")
    assert res.status_code == 200
    body = res.json()
    assert body["otpauth_uri"].startswith("otpauth://totp/")
    assert body["secret"] in body["otpauth_uri"]


async def test_setup_uri_names_the_site_and_the_account_at_its_host(db, clock, monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/mfa/setup")
    otp = pyotp.parse_uri(res.json()["otpauth_uri"])
    assert otp.name == f"{user['username']}@localhost"
    assert otp.issuer == "JustWiki"


def test_otpauth_account_takes_the_lowercased_host_without_scheme_port_or_path(monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://Wiki.Example.com:8443/base")
    otp = pyotp.parse_uri(mfa.provisioning_uri(pyotp.random_base32(), "alice", "JustWiki"))
    assert otp.name == "alice@wiki.example.com"


def test_otpauth_keeps_spaces_and_cjk_in_site_name_and_username(monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com")
    otp = pyotp.parse_uri(mfa.provisioning_uri(pyotp.random_base32(), "王 小明", "團隊 Wiki"))
    assert otp.name == "王 小明@wiki.example.com"
    assert otp.issuer == "團隊 Wiki"


async def test_wrong_code_does_not_enable_mfa(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        secret = (await client.post("/api/auth/mfa/setup")).json()["secret"]
        wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
        res = await client.post("/api/auth/mfa/enable", json={"code": wrong})
        assert res.status_code == 400
        status = (await client.get("/api/auth/mfa")).json()
    assert status["enabled"] is False


async def test_enable_returns_ten_recovery_codes_and_reports_enabled(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        _, codes = await enroll(client, clock)
        status = (await client.get("/api/auth/mfa")).json()
    assert len(codes) == 10
    assert len(set(codes)) == 10
    assert status == {"enabled": True, "recovery_codes_remaining": 10, "required": False}


async def test_totp_secret_is_stored_encrypted(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        secret, _ = await enroll(client, clock)
    rows = await db.execute_fetchall(
        "SELECT secret_enc FROM user_mfa WHERE user_id = ?", (user["id"],)
    )
    assert secret not in rows[0]["secret_enc"]
    assert mfa.decrypt_secret(rows[0]["secret_enc"]) == secret


async def test_enabling_mfa_ends_other_sessions_but_keeps_this_browser(db, clock):
    user = await make_user(db)
    async with browser() as other, browser() as client:
        await password_login(other, user)
        await password_login(client, user)
        await enroll(client, clock)
        assert (await client.get("/api/auth/me")).status_code == 200
        assert (await other.get("/api/auth/me")).status_code == 401


async def test_setup_is_refused_once_mfa_is_enabled(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        await enroll(client, clock)
        res = await client.post("/api/auth/mfa/setup")
    assert res.status_code == 409


async def test_disable_requires_a_valid_code(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        clock["t"] += 30
        bad = await client.post("/api/auth/mfa/disable", json={"code": "not-a-code"})
        assert bad.status_code == 400
        ok = await client.post(
            "/api/auth/mfa/disable", json={"code": code_at(secret, clock["t"])}
        )
        assert ok.status_code == 200
        assert (await client.get("/api/auth/me")).status_code == 200
    async with browser() as client:
        res = await password_login(client, user)
    assert res.json().get("mfa_required") is not True
    assert "token" in res.cookies


async def test_disable_also_discards_recovery_codes(db, clock):
    user, secret, codes = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": codes[0]})
        await client.post("/api/auth/mfa/disable", json={"code": code_at(secret, clock["t"])})
    rows = await db.execute_fetchall(
        "SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ?", (user["id"],)
    )
    assert rows[0]["n"] == 0


async def test_regenerating_recovery_codes_invalidates_the_old_set(db, clock):
    user, secret, old_codes = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        clock["t"] += 30
        res = await client.post(
            "/api/auth/mfa/recovery-codes", json={"code": code_at(secret, clock["t"])}
        )
        assert res.status_code == 200
        new_codes = res.json()["recovery_codes"]
    assert len(new_codes) == 10
    async with browser() as client:
        await password_login(client, user)
        assert (await client.post("/api/auth/login/mfa", json={"code": old_codes[1]})).status_code == 401
        assert (await client.post("/api/auth/login/mfa", json={"code": new_codes[0]})).status_code == 200


async def test_turning_mfa_off_is_refused_after_too_many_wrong_codes(db, clock):
    from app.services import mfa as mfa_service

    user, secret, _ = await mfa_user(db, clock)
    wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        clock["t"] += 30
        statuses = [
            (await client.post("/api/auth/mfa/disable", json={"code": wrong})).status_code
            for _ in range(mfa_service.SECOND_FACTOR_MAX_FAILURES)
        ]
        locked = await client.post("/api/auth/mfa/disable", json={"code": code_at(secret, clock["t"])})
        status = (await client.get("/api/auth/mfa")).json()
    assert statuses == [400] * mfa_service.SECOND_FACTOR_MAX_FAILURES
    assert locked.status_code == 429
    assert int(locked.headers["Retry-After"]) > 0
    assert status["enabled"] is True


async def test_wrong_codes_while_replacing_recovery_codes_also_lock_sign_in(db, clock):
    from app.services import mfa as mfa_service

    user, secret, _ = await mfa_user(db, clock)
    wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        clock["t"] += 30
        for _ in range(mfa_service.SECOND_FACTOR_MAX_FAILURES):
            await client.post("/api/auth/mfa/recovery-codes", json={"code": wrong})
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
    assert res.status_code == 429


async def test_api_tokens_cannot_manage_mfa(db, clock):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        token = (await client.post("/api/auth/tokens", json={"name": "t"})).json()["token"]
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as api:
        assert (await api.post("/api/auth/mfa/setup")).status_code == 403


# ── 登入 ──


async def test_password_alone_does_not_sign_in_an_mfa_user(db, clock):
    user, _, _ = await mfa_user(db, clock)
    async with browser() as client:
        res = await password_login(client, user)
        assert res.status_code == 200
        assert res.json() == {"mfa_required": True}
        assert "token" not in res.cookies
        assert (await client.get("/api/auth/me")).status_code == 401
        assert (await client.get("/api/pages")).status_code == 401


async def test_totp_code_completes_sign_in(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])}
        )
        assert res.status_code == 200
        assert res.json()["user"]["username"] == user["username"]
        assert "token" in res.cookies
        assert (await client.get("/api/auth/me")).status_code == 200


async def test_code_from_the_adjacent_time_step_is_accepted(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"], steps_ahead=-1)}
        )
    # 往前一格正好是綁定時用掉的那組，不能再用；往後一格才是可接受的時鐘誤差。
    assert res.status_code == 401
    async with browser() as client:
        await password_login(client, user)
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"], steps_ahead=1)}
        )
    assert res.status_code == 200


async def test_second_step_without_a_password_step_is_rejected(db, clock):
    _, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])}
        )
    assert res.status_code == 401
    assert res.json()["detail"] == "MFA challenge expired"


async def test_challenge_expires_after_five_minutes(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        clock["t"] += 301
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])}
        )
    assert res.status_code == 401
    assert res.json()["detail"] == "MFA challenge expired"


async def test_a_totp_code_works_only_once(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    code = code_at(secret, clock["t"])
    async with browser() as client:
        await password_login(client, user)
        assert (await client.post("/api/auth/login/mfa", json={"code": code})).status_code == 200
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/login/mfa", json={"code": code})
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid code"


async def test_recovery_code_signs_in_once(db, clock):
    user, _, codes = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        # 使用者可能輸入小寫或不帶連字號，視為同一組。
        typed = codes[0].replace("-", "").lower()
        assert (await client.post("/api/auth/login/mfa", json={"code": typed})).status_code == 200
        status = (await client.get("/api/auth/mfa")).json()
    assert status["recovery_codes_remaining"] == 9
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/login/mfa", json={"code": codes[0]})
    assert res.status_code == 401


async def test_too_many_wrong_codes_void_the_challenge(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    good = code_at(secret, clock["t"])
    wrong = "000000" if good != "000000" else "111111"
    async with browser() as client:
        await password_login(client, user)
        for _ in range(4):
            res = await client.post("/api/auth/login/mfa", json={"code": wrong})
            assert res.json()["detail"] == "Invalid code"
        res = await client.post("/api/auth/login/mfa", json={"code": wrong})
        assert res.json()["detail"] == "MFA challenge expired"
        res = await client.post("/api/auth/login/mfa", json={"code": good})
    assert res.status_code == 401
    assert res.json()["detail"] == "MFA challenge expired"


async def test_wrong_codes_across_sign_ins_lock_the_second_step(db, clock):
    from app.services import mfa as mfa_service

    user, secret, _ = await mfa_user(db, clock)
    wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
    statuses = []
    async with browser() as client:
        # 每次重新輸入密碼都拿到新的 challenge，每個只猜 4 次，不會碰到單一 challenge 的上限。
        for attempt in range(12):
            if attempt % 4 == 0:
                await password_login(client, user)
            statuses.append((await client.post("/api/auth/login/mfa", json={"code": wrong})).status_code)
        await password_login(client, user)
        locked = await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
    assert statuses == [401] * 10 + [429] * 2
    assert locked.status_code == 429
    assert int(locked.headers["Retry-After"]) > 0

    clock["t"] += mfa_service.SECOND_FACTOR_LOCKOUT_WINDOW
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
    assert res.status_code == 200


async def test_concurrent_wrong_codes_cannot_outrun_the_account_lock(db, clock, monkeypatch):
    import asyncio

    from app import database

    # 寫入鎖是模組層級的 asyncio.Lock，第一次有人排隊時會綁定當下的 event loop；
    # 每個測試各有自己的 loop，前面測試綁過的鎖在這裡一排隊就會出錯。
    monkeypatch.setattr(database, "_writer_lock", asyncio.Lock())

    user, secret, _ = await mfa_user(db, clock)
    wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
    clients = [browser() for _ in range(3)]
    try:
        for client in clients:
            await password_login(client, user)
        responses = await asyncio.gather(*(
            client.post("/api/auth/login/mfa", json={"code": wrong})
            for client in clients
            for _ in range(5)
        ))
    finally:
        for client in clients:
            await client.aclose()
    assert sorted(r.status_code for r in responses) == [401] * 10 + [429] * 5


async def test_signing_in_clears_earlier_wrong_codes(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    wrong = "000000" if code_at(secret, clock["t"]) != "000000" else "111111"
    async with browser() as client:
        for attempt in range(9):
            if attempt % 3 == 0:
                await password_login(client, user)
            await client.post("/api/auth/login/mfa", json={"code": wrong})
        await password_login(client, user)
        ok = await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
    assert ok.status_code == 200
    async with browser() as client:
        await password_login(client, user)
        statuses = [
            (await client.post("/api/auth/login/mfa", json={"code": wrong})).status_code
            for _ in range(2)
        ]
    assert statuses == [401, 401]


async def test_second_step_is_rate_limited_per_ip(db, clock, monkeypatch):
    from app.routers import auth_router

    user, _, _ = await mfa_user(db, clock)
    auth_router._login_attempts.clear()
    monkeypatch.setattr(auth_router, "_RATE_LIMIT_MAX", 5)
    async with browser() as client:
        await password_login(client, user)
        statuses = [
            (await client.post("/api/auth/login/mfa", json={"code": "000000"})).status_code
            for _ in range(5)
        ]
    assert statuses[-1] == 429


async def test_deactivated_user_cannot_finish_second_step(db, clock):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        await db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user["id"],))
        await db.commit()
        res = await client.post(
            "/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])}
        )
    assert res.status_code == 401


# ── 管理員 ──


async def test_admin_user_list_shows_mfa_status(db, clock, admin_client):
    plain = await make_user(db)
    protected, _, _ = await mfa_user(db, clock)
    by_id = {}
    for page in itertools.count(1):
        body = (await admin_client.get("/api/users", params={"per_page": 200, "page": page})).json()
        by_id.update({u["id"]: u for u in body["users"]})
        if page * body["per_page"] >= body["total"]:
            break
    assert by_id[plain["id"]]["mfa_enabled"] == 0
    assert by_id[protected["id"]]["mfa_enabled"] == 1


async def test_admin_reset_clears_mfa_and_ends_sessions(db, clock, admin_client):
    user, secret, _ = await mfa_user(db, clock)
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        res = await admin_client.delete(f"/api/users/{user['id']}/mfa")
        assert res.status_code == 204
        assert (await client.get("/api/auth/me")).status_code == 401
    async with browser() as client:
        res = await password_login(client, user)
    assert "token" in res.cookies
    rows = await db.execute_fetchall(
        "SELECT (SELECT COUNT(*) FROM user_mfa WHERE user_id = ?) AS mfa, "
        "(SELECT COUNT(*) FROM mfa_recovery_codes WHERE user_id = ?) AS codes",
        (user["id"], user["id"]),
    )
    assert (rows[0]["mfa"], rows[0]["codes"]) == (0, 0)


async def test_only_admins_can_reset_mfa(db, clock, auth_client):
    user, _, _ = await mfa_user(db, clock)
    res = await auth_client.delete(f"/api/users/{user['id']}/mfa")
    assert res.status_code == 403


async def test_admin_reset_of_unknown_user_is_404(admin_client):
    assert (await admin_client.delete("/api/users/999999/mfa")).status_code == 404


# ── 強制 MFA ──


async def test_enforcement_setting_round_trips(admin_client, set_enforcement):
    assert (await admin_client.put("/api/settings", json={"mfa_enforcement": "nope"})).status_code == 422
    res = await admin_client.put("/api/settings", json={"mfa_enforcement": "admins"})
    assert res.status_code == 200
    assert res.json()["mfa_enforcement"] == "admins"


async def test_enforcement_defaults_to_off(client):
    assert (await client.get("/api/settings")).json()["mfa_enforcement"] == "off"


async def test_unenrolled_user_under_enforcement_can_only_enroll(db, clock, set_enforcement):
    await set_enforcement("all")
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        me = await client.get("/api/auth/me")
        assert me.status_code == 200
        assert me.json()["mfa_enrollment_required"] is True
        blocked = await client.get("/api/pages")
        assert blocked.status_code == 403
        assert blocked.json()["detail"] == "MFA enrollment required"
        assert (await client.post("/api/auth/tokens", json={"name": "t"})).status_code == 403
        assert (await client.get("/api/auth/mfa")).json()["required"] is True
        await enroll(client, clock)
        assert (await client.get("/api/auth/me")).json()["mfa_enrollment_required"] is False
        assert (await client.get("/api/pages")).status_code == 200


async def test_password_login_says_enrollment_is_pending_under_enforcement(db, set_enforcement):
    await set_enforcement("all")
    user = await make_user(db)
    async with browser() as client:
        res = await password_login(client, user)
    assert res.status_code == 200
    assert res.json()["user"]["mfa_enrollment_required"] is True


async def test_password_login_says_no_enrollment_is_pending_without_enforcement(db, set_enforcement):
    await set_enforcement("off")
    user = await make_user(db)
    async with browser() as client:
        res = await password_login(client, user)
    assert res.json()["user"]["mfa_enrollment_required"] is False


async def test_mfa_login_says_no_enrollment_is_pending(db, clock, set_enforcement):
    user, secret, _ = await mfa_user(db, clock)
    await set_enforcement("all")
    async with browser() as client:
        await password_login(client, user)
        res = await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
    assert res.status_code == 200
    assert res.json()["user"]["mfa_enrollment_required"] is False


async def test_admins_only_enforcement_leaves_editors_alone(db, clock, set_enforcement):
    await set_enforcement("admins")
    editor = await make_user(db, "editor")
    admin = await make_user(db, "admin")
    async with browser() as client:
        await password_login(client, editor)
        assert (await client.get("/api/pages")).status_code == 200
    async with browser() as client:
        await password_login(client, admin)
        assert (await client.get("/api/pages")).status_code == 403


async def test_enforcement_off_does_not_gate(db, set_enforcement):
    await set_enforcement("off")
    user = await make_user(db, "admin")
    async with browser() as client:
        await password_login(client, user)
        assert (await client.get("/api/auth/me")).json()["mfa_enrollment_required"] is False
        assert (await client.get("/api/pages")).status_code == 200


async def test_sso_sessions_are_not_gated(db, set_enforcement):
    await set_enforcement("all")
    user = await make_user(db)
    token = create_token(user["id"], user["username"], user["role"], login_method="sso")
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as client:
        assert (await client.get("/api/pages")).status_code == 200


async def test_existing_api_tokens_keep_working_under_enforcement(db, set_enforcement):
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        token = (await client.post("/api/auth/tokens", json={"name": "t"})).json()["token"]
    await set_enforcement("all")
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as api:
        assert (await api.get("/api/pages")).status_code == 200


async def test_mfa_cannot_be_disabled_while_enforced(db, clock, set_enforcement):
    user, secret, _ = await mfa_user(db, clock)
    await set_enforcement("all")
    async with browser() as client:
        await password_login(client, user)
        await client.post("/api/auth/login/mfa", json={"code": code_at(secret, clock["t"])})
        clock["t"] += 30
        res = await client.post(
            "/api/auth/mfa/disable", json={"code": code_at(secret, clock["t"])}
        )
    assert res.status_code == 403


async def test_unenrolled_session_is_treated_as_a_guest_by_old_url_redirects(
    db, admin_client, set_enforcement
):
    from app.services.page_redirect import normalize_old_path

    page = (await admin_client.post("/api/pages", json={"title": "MFA redirect target"})).json()
    await db.execute(
        "INSERT INTO page_redirects (old_path, page_id) VALUES (?, ?)",
        (normalize_old_path("/mfa-old-path"), page["id"]),
    )
    await db.commit()
    user = await make_user(db)
    async with browser() as client:
        await password_login(client, user)
        assert (await client.get("/mfa-old-path")).status_code == 301
        await set_enforcement("all")
        assert (await client.get("/mfa-old-path")).status_code != 301
