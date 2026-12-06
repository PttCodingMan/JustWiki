"""app.main: startup security checks, lifespan wiring, CSRF referer handling
and response hardening headers."""
import asyncio
import contextlib
import logging
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app import main
from app.auth import hash_password
from app.config import settings
from app.main import app
from app.services.accounts import DISABLED_PASSWORD_HASH

STRONG_KEY = "x" * 48


@pytest.fixture
def dev_env(monkeypatch):
    """Plain localhost development defaults with a strong secret."""
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", False)
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "")
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr(STRONG_KEY))
    monkeypatch.setattr(settings, "OIDC_ENABLED", False)
    monkeypatch.setattr(settings, "LDAP_ENABLED", False)


# ── _looks_production ──────────────────────────────────────────────────────


def test_localhost_defaults_are_not_production(dev_env, monkeypatch):
    assert main._looks_production() is False
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://127.0.0.1:8000")
    assert main._looks_production() is False
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "   ")
    assert main._looks_production() is False


@pytest.mark.parametrize(
    "attr,value",
    [
        ("RUNNING_IN_DOCKER", True),
        ("COOKIE_SECURE", True),
        ("PUBLIC_BASE_URL", "https://wiki.example.com"),
        ("PUBLIC_BASE_URL", "http://10.0.0.5:8000"),
        ("ALLOWED_ORIGINS", "https://wiki.example.com"),
    ],
)
def test_production_signals(dev_env, monkeypatch, attr, value):
    monkeypatch.setattr(settings, attr, value)
    assert main._looks_production() is True


# ── _check_security ────────────────────────────────────────────────────────


@pytest.mark.parametrize("weak", ["change-me-to-random-string", "secret", ""])
def test_insecure_secret_fatal_in_production(dev_env, monkeypatch, weak):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr(weak))
    with pytest.raises(RuntimeError, match="SECRET_KEY is set to an insecure default"):
        main._check_security()


def test_insecure_secret_only_warns_in_dev(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr("secret"))
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        main._check_security()  # must not raise
    crit = [r for r in caplog.records if r.levelno == logging.CRITICAL]
    assert crit and "SECRET_KEY is set to an insecure default" in crit[0].getMessage()


def test_clean_dev_config_logs_nothing(dev_env, caplog):
    with caplog.at_level(logging.DEBUG, logger="justwiki"):
        main._check_security()
    assert [r for r in caplog.records if r.name == "justwiki"] == []


def test_production_without_secure_cookie_warns(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        main._check_security()
    assert "COOKIE_SECURE=false" in caplog.text


def test_production_with_https_base_url_has_no_cookie_warning(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com")
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        main._check_security()
    assert "COOKIE_SECURE=false" not in caplog.text


def test_sso_over_plain_http_warns(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)
    monkeypatch.setattr(settings, "LDAP_SERVER", "ldaps://ldap")
    monkeypatch.setattr(settings, "LDAP_BIND_DN", "cn=svc")
    monkeypatch.setattr(settings, "LDAP_USER_BASE", "ou=people")
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        main._check_security()
    assert "OIDC/LDAP is enabled but COOKIE_SECURE=false" in caplog.text
    assert "LDAP login will fail" not in caplog.text


def test_sso_with_https_base_url_does_not_warn_about_plaintext(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com")
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", "google")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_SECRET", SecretStr("s"))
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        main._check_security()
    assert "travel in plaintext" not in caplog.text
    assert "no provider is fully configured" not in caplog.text


def test_oidc_enabled_with_no_providers_logs_error(dev_env, monkeypatch, caplog):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", " , ")
    with caplog.at_level(logging.ERROR, logger="justwiki"):
        main._check_security()
    assert "OIDC_PROVIDERS is empty" in caplog.text


def _oidc_unconfigured(monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", "google,github,generic")
    for pid in ("GOOGLE", "GITHUB", "GENERIC"):
        monkeypatch.setattr(settings, f"OIDC_{pid}_CLIENT_ID", "")
        monkeypatch.setattr(settings, f"OIDC_{pid}_CLIENT_SECRET", SecretStr(""))
    monkeypatch.setattr(settings, "OIDC_GENERIC_DISCOVERY", "")


def test_oidc_enabled_with_no_configured_provider_logs_error(dev_env, monkeypatch, caplog):
    _oidc_unconfigured(monkeypatch)
    # A generic client without a discovery URL is not usable either.
    monkeypatch.setattr(settings, "OIDC_GENERIC_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "OIDC_GENERIC_CLIENT_SECRET", SecretStr("s"))
    with caplog.at_level(logging.ERROR, logger="justwiki"):
        main._check_security()
    assert "no provider is fully configured" in caplog.text


@pytest.mark.parametrize("pid", ["GITHUB", "GENERIC"])
def test_oidc_single_configured_provider_is_enough(dev_env, monkeypatch, caplog, pid):
    _oidc_unconfigured(monkeypatch)
    monkeypatch.setattr(settings, f"OIDC_{pid}_CLIENT_ID", "id")
    monkeypatch.setattr(settings, f"OIDC_{pid}_CLIENT_SECRET", SecretStr("s"))
    monkeypatch.setattr(settings, "OIDC_GENERIC_DISCOVERY", "https://idp/.well-known/openid-configuration")
    with caplog.at_level(logging.ERROR, logger="justwiki"):
        main._check_security()
    assert "no provider is fully configured" not in caplog.text


def test_configured_provider_not_in_list_does_not_count(dev_env, monkeypatch, caplog):
    _oidc_unconfigured(monkeypatch)
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", "github")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_SECRET", SecretStr("s"))
    with caplog.at_level(logging.ERROR, logger="justwiki"):
        main._check_security()
    assert "no provider is fully configured" in caplog.text


@pytest.mark.parametrize("missing", ["LDAP_SERVER", "LDAP_BIND_DN", "LDAP_USER_BASE"])
def test_ldap_incomplete_config_logs_error(dev_env, monkeypatch, caplog, missing):
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)
    monkeypatch.setattr(settings, "LDAP_SERVER", "ldaps://ldap")
    monkeypatch.setattr(settings, "LDAP_BIND_DN", "cn=svc")
    monkeypatch.setattr(settings, "LDAP_USER_BASE", "ou=people")
    monkeypatch.setattr(settings, missing, "")
    with caplog.at_level(logging.ERROR, logger="justwiki"):
        main._check_security()
    assert "LDAP login will fail" in caplog.text


# ── _enforce_admin_password ────────────────────────────────────────────────


class _NoAdminDB:
    async def execute_fetchall(self, sql, params=()):
        assert "role = 'admin'" in sql
        return []


@pytest.fixture
def no_admin_db(monkeypatch):
    async def _get_db():
        return _NoAdminDB()

    monkeypatch.setattr(main, "get_db", _get_db)


@pytest.mark.asyncio
async def test_first_admin_with_weak_password_fatal_in_production(dev_env, no_admin_db, monkeypatch):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("password"))
    with pytest.raises(RuntimeError, match="weak default"):
        await main._enforce_admin_password()


@pytest.mark.asyncio
async def test_first_admin_with_weak_password_warns_in_dev(dev_env, no_admin_db, monkeypatch, caplog):
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("admin"))
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        await main._enforce_admin_password()
    assert "ADMIN_PASS is set to a weak default" in caplog.text


@pytest.mark.asyncio
async def test_first_admin_with_strong_password_is_silent(dev_env, no_admin_db, monkeypatch, caplog):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("a-long-strong-pass"))
    with caplog.at_level(logging.WARNING, logger="justwiki"):
        await main._enforce_admin_password()
    assert caplog.text == ""


@pytest.mark.asyncio
async def test_dev_skips_stored_password_check(dev_env, admin_user, monkeypatch):
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("admin"))

    async def _boom(*a, **kw):
        raise AssertionError("bcrypt check must not run outside production")

    monkeypatch.setattr(main, "verify_password_async", _boom)
    await main._enforce_admin_password()


@pytest.mark.asyncio
async def test_production_admin_user_not_found_is_skipped(dev_env, admin_user, monkeypatch):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("admin"))
    monkeypatch.setattr(settings, "ADMIN_USER", f"nobody-{uuid.uuid4().hex[:8]}")

    async def _boom(*a, **kw):
        raise AssertionError("no stored password to check")

    monkeypatch.setattr(main, "verify_password_async", _boom)
    await main._enforce_admin_password()


@pytest.mark.asyncio
async def test_production_sso_only_admin_is_skipped(db, dev_env, admin_user, monkeypatch):
    """An admin with the disabled password marker has no password to guess."""
    name = f"ssoadmin-{uuid.uuid4().hex[:8]}"
    cur = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')",
        (name, DISABLED_PASSWORD_HASH),
    )
    await db.commit()
    try:
        monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
        monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("admin"))
        monkeypatch.setattr(settings, "ADMIN_USER", name)

        async def _boom(*a, **kw):
            raise AssertionError("disabled hash must not be bcrypt-checked")

        monkeypatch.setattr(main, "verify_password_async", _boom)
        await main._enforce_admin_password()
    finally:
        await db.execute("DELETE FROM users WHERE id = ?", (cur.lastrowid,))
        await db.commit()


@pytest.mark.asyncio
async def test_production_weak_stored_password_replaced_and_sessions_revoked(db, dev_env, monkeypatch):
    name = f"weakadmin-{uuid.uuid4().hex[:8]}"
    cur = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')",
        (name, hash_password("123456")),
    )
    await db.commit()
    try:
        monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
        monkeypatch.setattr(settings, "ADMIN_USER", name)
        monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr("fresh-strong-pass"))
        await main._enforce_admin_password()
        rows = await db.execute_fetchall(
            "SELECT password_hash, session_gen FROM users WHERE id = ?", (cur.lastrowid,)
        )
        from app.auth import verify_password

        assert verify_password("fresh-strong-pass", rows[0]["password_hash"])
        assert not verify_password("123456", rows[0]["password_hash"])
        assert rows[0]["session_gen"] == 1
    finally:
        await db.execute("DELETE FROM users WHERE id = ?", (cur.lastrowid,))
        await db.commit()


# ── lifespan ───────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_lifespan_boot_order_and_shutdown(dev_env, monkeypatch):
    events = []
    reminder_started = asyncio.Event()

    def _check():
        events.append("check_security")

    async def _backup():
        events.append("backup_before_migrations")

    async def _init_db():
        events.append("init_db")

    async def _enforce():
        events.append("enforce_admin_password")

    async def _ensure():
        events.append("ensure_admin_exists")

    async def _seed(db):
        assert db is not None
        events.append("seed_welcome_page")

    async def _loop():
        reminder_started.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            events.append("reminders_cancelled")
            raise

    @contextlib.asynccontextmanager
    async def _mcp():
        events.append("mcp_enter")
        yield
        events.append("mcp_exit")

    async def _close():
        events.append("close_db")

    monkeypatch.setattr(main, "_check_security", _check)
    monkeypatch.setattr(main, "backup_before_migrations", _backup)
    monkeypatch.setattr(main, "init_db", _init_db)
    monkeypatch.setattr(main, "_enforce_admin_password", _enforce)
    monkeypatch.setattr(main, "ensure_admin_exists", _ensure)
    monkeypatch.setattr(main, "seed_welcome_page", _seed)
    monkeypatch.setattr(main, "review_reminder_loop", _loop)
    monkeypatch.setattr(main, "mcp_session_manager", _mcp)
    monkeypatch.setattr(main, "close_db", _close)

    async with main.lifespan(app):
        await asyncio.wait_for(reminder_started.wait(), 1)
        events.append("serving")

    assert events == [
        "check_security",
        "backup_before_migrations",
        "init_db",
        "enforce_admin_password",
        "ensure_admin_exists",
        "seed_welcome_page",
        "mcp_enter",
        "serving",
        "mcp_exit",
        "reminders_cancelled",
        "close_db",
    ]


@pytest.mark.asyncio
async def test_lifespan_aborts_before_db_on_insecure_config(dev_env, monkeypatch):
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr("secret"))

    async def _init_db():
        raise AssertionError("init_db must not run")

    monkeypatch.setattr(main, "init_db", _init_db)
    with pytest.raises(RuntimeError, match="Refusing to start"):
        async with main.lifespan(app):
            pass


# ── CSRF: Referer fallback ─────────────────────────────────────────────────


async def _cookie_post(token, path="/api/pages", **headers):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        c.cookies.set("token", token)
        # Invalid body: if CSRF lets the request through, validation answers 422.
        return await c.post(path, json={}, headers=headers)


@pytest.mark.asyncio
async def test_csrf_allowed_referer_passes(admin_user):
    res = await _cookie_post(admin_user["token"], Referer="http://localhost:5173/page/abc?x=1")
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_csrf_127_referer_passes(admin_user):
    res = await _cookie_post(admin_user["token"], Referer="http://127.0.0.1:9999/x")
    assert res.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "referer",
    [
        "https://evil.example.com/page",
        "http://localhost.evil.com/",
        "/relative/only",          # no scheme/netloc → no origin
        "http://[::1/broken",      # urlsplit raises ValueError
    ],
)
async def test_csrf_bad_referer_blocked(admin_user, referer):
    res = await _cookie_post(admin_user["token"], Referer=referer)
    assert res.status_code == 403
    assert res.json()["detail"] == "CSRF check failed: origin not allowed"


@pytest.mark.asyncio
async def test_csrf_origin_takes_precedence_over_referer(admin_user):
    res = await _cookie_post(
        admin_user["token"], Origin="https://evil.example.com", Referer="http://localhost:5173/"
    )
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_csrf_exempt_path_with_trailing_slash(admin_user):
    res = await _cookie_post(admin_user["token"], path="/api/auth/logout/", Origin="https://evil.example.com")
    assert res.status_code != 403


# ── Security headers ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_html_response_gets_csp_and_frame_deny(auth_client):
    created = await auth_client.post("/api/pages", json={"title": "CSP html", "content_md": "hi"})
    slug = created.json()["slug"]
    res = await auth_client.get(f"/api/export/page/{slug}")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/html")
    assert res.headers["content-security-policy"] == main._CSP
    assert "frame-ancestors 'none'" in res.headers["content-security-policy"]
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["x-content-type-options"] == "nosniff"


@pytest.mark.asyncio
async def test_json_response_has_no_csp(client):
    res = await client.get("/api/health")
    assert res.json() == {"status": "ok"}
    assert "content-security-policy" not in res.headers
    assert "x-frame-options" not in res.headers
    assert res.headers["referrer-policy"] == "strict-origin-when-cross-origin"


@pytest.mark.asyncio
async def test_hsts_only_when_cookies_secure(client, monkeypatch):
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    res = await client.get("/api/health")
    assert "strict-transport-security" not in res.headers

    monkeypatch.setattr(settings, "COOKIE_SECURE", True)
    res = await client.get("/api/health")
    assert res.headers["strict-transport-security"] == "max-age=31536000"

    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com")
    res = await client.get("/api/health")
    assert res.headers["strict-transport-security"] == "max-age=31536000"


@pytest.mark.asyncio
async def test_hsts_include_subdomains_is_opt_in(client, monkeypatch):
    monkeypatch.setattr(settings, "COOKIE_SECURE", True)
    monkeypatch.setattr(settings, "HSTS_INCLUDE_SUBDOMAINS", True)
    res = await client.get("/api/health")
    assert res.headers["strict-transport-security"] == "max-age=31536000; includeSubDomains"

    # Never sent over plain HTTP, whatever the setting.
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    res = await client.get("/api/health")
    assert "strict-transport-security" not in res.headers
