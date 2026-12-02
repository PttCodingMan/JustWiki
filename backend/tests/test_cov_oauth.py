"""OIDC router + service coverage: the authlib exchange, userinfo fetchers,
provider registry and the login/callback HTTP flow.

The IdP is never contacted: authlib clients are replaced with in-process
fakes (or, for GitHub's static authorize URL, the real authlib client is
used, since building that redirect needs no network).
"""
import uuid
from urllib.parse import parse_qs, urlsplit

import pytest
from authlib.integrations.starlette_client import OAuthError
from fastapi.responses import RedirectResponse
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app.config import settings
from app.main import app
from app.routers.oauth_router import _error_redirect, _safe_redirect
from app.services import oidc
from app.services.oidc import (
    OAuthAccessError,
    UserInfo,
    _fetch_github_userinfo,
    _fetch_oidc_userinfo,
    _provider_configured,
    authenticate_and_provision,
    exchange_and_resolve,
    get_oauth,
    list_enabled_providers,
)


# ── Helpers ────────────────────────────────────────────────────────────────


def _uniq(prefix: str = "u") -> str:
    return f"{prefix}{uuid.uuid4().hex[:10]}"


@pytest.fixture
def no_gates(monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAIL_DOMAINS", "")
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAILS", "")
    monkeypatch.setattr(settings, "OIDC_REQUIRED_GROUPS", "")


@pytest.fixture
def all_providers(monkeypatch):
    """Configure all three providers and drop any cached registry."""
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", "google, github ,generic,")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_ID", "g-id")
    monkeypatch.setattr(settings, "OIDC_GOOGLE_CLIENT_SECRET", SecretStr("g-secret"))
    monkeypatch.setattr(settings, "OIDC_GITHUB_CLIENT_ID", "gh-id")
    monkeypatch.setattr(settings, "OIDC_GITHUB_CLIENT_SECRET", SecretStr("gh-secret"))
    monkeypatch.setattr(settings, "OIDC_GENERIC_CLIENT_ID", "gen-id")
    monkeypatch.setattr(settings, "OIDC_GENERIC_CLIENT_SECRET", SecretStr("gen-secret"))
    monkeypatch.setattr(settings, "OIDC_GENERIC_DISCOVERY", "https://idp.example/.well-known/openid-configuration")
    monkeypatch.setattr(settings, "OIDC_GENERIC_NAME", "Acme SSO")
    monkeypatch.setattr(oidc, "_oauth", None)


class _FakeResp:
    def __init__(self, data, status=200):
        self._data = data
        self.status = status

    def raise_for_status(self):
        if self.status >= 400:
            raise RuntimeError(f"HTTP {self.status}")

    def json(self):
        return self._data


class _FakeGitHubClient:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    async def get(self, path, token=None):
        self.calls.append((path, token))
        return self.responses[path]


class _FakeOIDCClient:
    """Stands in for authlib's StarletteOAuth2App."""

    def __init__(self, token=None, exc=None, github_responses=None):
        self.token = token
        self.exc = exc
        self.authorize_calls = []
        self.github = _FakeGitHubClient(github_responses or {})

    async def authorize_redirect(self, request, redirect_uri):
        self.authorize_calls.append(redirect_uri)
        return RedirectResponse("https://idp.example/authorize?state=s", status_code=302)

    async def authorize_access_token(self, request):
        if self.exc is not None:
            raise self.exc
        return self.token

    async def get(self, path, token=None):
        return await self.github.get(path, token=token)


class _FakeOAuth:
    def __init__(self, clients):
        self.clients = clients

    def create_client(self, name):
        return self.clients.get(name)


# ── _safe_redirect / _error_redirect ───────────────────────────────────────


@pytest.mark.parametrize(
    "raw,expected",
    [
        (None, "/"),
        ("", "/"),
        (123, "/"),
        ("/page/abc?x=1#h", "/page/abc?x=1#h"),
        ("/", "/"),
        ("https://evil.com/", "/"),
        ("javascript:alert(1)", "/"),
        ("//evil.com", "/"),
        ("/\\evil.com", "/"),
        ("/ok\\..\\evil", "/"),
        ("/a\nSet-Cookie: x=1", "/"),
        ("/a\rb", "/"),
        ("/a\tb", "/"),
        ("evil.com/path", "/"),
    ],
)
def test_safe_redirect(raw, expected):
    assert _safe_redirect(raw) == expected


def test_error_redirect_with_and_without_detail():
    res = _error_redirect("domain_not_allowed", "Email domain 'x.com' is not allowed.")
    assert res.status_code == 303
    loc = urlsplit(res.headers["location"])
    assert loc.path == "/login"
    assert parse_qs(loc.query) == {
        "error": ["domain_not_allowed"],
        "detail": ["Email domain 'x.com' is not allowed."],
    }

    res = _error_redirect("oauth_failed")
    assert res.headers["location"] == "/login?error=oauth_failed"


# ── Provider registry ──────────────────────────────────────────────────────


def test_provider_configured_unknown_id_is_false(all_providers):
    assert _provider_configured("okta") is False
    assert _provider_configured("") is False


def test_list_enabled_providers_all_configured(all_providers, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_PROVIDERS", "google,github,generic,okta")
    assert list_enabled_providers() == [
        {"id": "google", "name": "Google"},
        {"id": "github", "name": "GitHub"},
        {"id": "generic", "name": "Acme SSO"},
    ]
    # Blank generic name falls back to the default label.
    monkeypatch.setattr(settings, "OIDC_GENERIC_NAME", "")
    assert list_enabled_providers()[-1] == {"id": "generic", "name": "Company SSO"}


def test_get_oauth_registers_configured_providers(all_providers):
    oauth = get_oauth()

    google = oauth.create_client("google")
    assert google.client_id == "g-id"
    assert google.client_secret == "g-secret"
    assert google._server_metadata_url == settings.OIDC_GOOGLE_DISCOVERY
    assert google.client_kwargs == {"scope": "openid email profile", "code_challenge_method": "S256"}

    github = oauth.create_client("github")
    assert github.client_id == "gh-id"
    assert github.access_token_url == "https://github.com/login/oauth/access_token"
    assert github.authorize_url == "https://github.com/login/oauth/authorize"
    assert github.api_base_url == "https://api.github.com/"
    assert github.client_kwargs == {"scope": "read:user user:email"}

    generic = oauth.create_client("generic")
    assert generic.client_id == "gen-id"
    assert generic._server_metadata_url == "https://idp.example/.well-known/openid-configuration"

    assert oauth.create_client("okta") is None
    # Cached: later calls return the same registry, even if settings change.
    assert get_oauth() is oauth


def test_get_oauth_skips_unconfigured_providers(all_providers, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_GITHUB_CLIENT_SECRET", SecretStr(""))
    monkeypatch.setattr(settings, "OIDC_GENERIC_DISCOVERY", "")
    oauth = get_oauth()
    assert oauth.create_client("google") is not None
    assert oauth.create_client("github") is None
    assert oauth.create_client("generic") is None


# ── Userinfo fetchers ──────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_github_userinfo_public_email():
    client = _FakeGitHubClient({
        "user": _FakeResp({"id": 42, "email": "Octo@Example.COM", "name": "Octo Cat", "login": "octo"}),
    })
    info = await _fetch_github_userinfo(client, {"access_token": "t"})
    assert info == UserInfo(
        provider="github", subject="42", email="octo@example.com",
        email_verified=True, display_name="Octo Cat", groups=[],
    )
    # No secondary call when the profile already has an email.
    assert [c[0] for c in client.calls] == ["user"]
    assert client.calls[0][1] == {"access_token": "t"}


@pytest.mark.asyncio
async def test_github_userinfo_private_email_uses_verified_primary():
    client = _FakeGitHubClient({
        "user": _FakeResp({"id": 7, "email": None, "name": None, "login": "ghost"}),
        "user/emails": _FakeResp([
            {"email": "unverified@x.com", "primary": True, "verified": False},
            {"email": "secondary@x.com", "primary": False, "verified": True},
            {"email": "Primary@X.com", "primary": True, "verified": True},
            {"email": "later@x.com", "primary": True, "verified": True},
        ]),
    })
    info = await _fetch_github_userinfo(client, {})
    assert info.email == "primary@x.com"
    assert info.subject == "7"
    assert info.display_name == "ghost"  # name missing → login
    assert [c[0] for c in client.calls] == ["user", "user/emails"]


@pytest.mark.asyncio
async def test_github_userinfo_no_verified_email_rejected():
    client = _FakeGitHubClient({
        "user": _FakeResp({"id": 7}),
        "user/emails": _FakeResp([{"email": "a@x.com", "primary": True, "verified": False}]),
    })
    with pytest.raises(OAuthAccessError) as exc:
        await _fetch_github_userinfo(client, {})
    assert exc.value.code == "github_no_email"


@pytest.mark.asyncio
async def test_github_userinfo_display_name_empty_when_absent():
    client = _FakeGitHubClient({"user": _FakeResp({"id": 1, "email": "a@x.com"})})
    info = await _fetch_github_userinfo(client, {})
    assert info.display_name == ""


@pytest.mark.asyncio
async def test_github_userinfo_http_error_propagates():
    client = _FakeGitHubClient({"user": _FakeResp({}, status=500)})
    with pytest.raises(RuntimeError, match="HTTP 500"):
        await _fetch_github_userinfo(client, {})


def test_oidc_userinfo_maps_claims():
    info = _fetch_oidc_userinfo("generic", {"userinfo": {
        "sub": 1234,
        "email": "Alice@Corp.Example",
        "email_verified": True,
        "preferred_username": "alice",
        "groups": ("wiki-users", "eng"),
    }})
    assert info == UserInfo(
        provider="generic", subject="1234", email="alice@corp.example",
        email_verified=True, display_name="alice", groups=["wiki-users", "eng"],
    )


def test_oidc_userinfo_defaults():
    info = _fetch_oidc_userinfo("google", {"userinfo": {"sub": "s", "email": "b@x.com", "name": "Bob"}})
    assert info.email_verified is False  # absent claim is never treated as verified
    assert info.display_name == "Bob"
    assert info.groups == []


@pytest.mark.parametrize("token", [{}, {"userinfo": None}, {"userinfo": {"sub": "s", "email": ""}}])
def test_oidc_userinfo_without_email_rejected(token):
    with pytest.raises(OAuthAccessError) as exc:
        _fetch_oidc_userinfo("google", token)
    assert exc.value.code == "no_email"


@pytest.mark.parametrize("sub", [None, "", "  "])
def test_oidc_userinfo_without_subject_rejected(sub):
    userinfo = {"email": "a@x.com"}
    if sub is not None:
        userinfo["sub"] = sub
    with pytest.raises(OAuthAccessError) as exc:
        _fetch_oidc_userinfo("google", {"userinfo": userinfo})
    assert exc.value.code == "oauth_failed"


def test_oauth_access_error_message():
    e = OAuthAccessError("code_only")
    assert str(e) == "code_only" and e.detail == ""
    e = OAuthAccessError("c", "human detail")
    assert str(e) == "human detail" and e.code == "c"


# ── Provisioning edge cases ────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_identity_match_for_deactivated_user_rejected(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    sub = _uniq("sub")
    info = UserInfo("google", sub, f"{_uniq()}@ex.com", True, "D", [])
    user = await authenticate_and_provision(info)

    await db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user["id"],))
    await db.commit()

    with pytest.raises(OAuthAccessError) as exc:
        await authenticate_and_provision(info)
    assert exc.value.code == "user_disabled"


@pytest.mark.asyncio
async def test_identity_match_records_last_login(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    sub = _uniq("sub")
    info = UserInfo("generic", sub, f"{_uniq()}@ex.com", False, "", [])
    first = await authenticate_and_provision(info)
    await db.execute(
        "UPDATE auth_identities SET last_login_at = NULL WHERE provider = 'generic' AND subject = ?", (sub,)
    )
    await db.commit()

    again = await authenticate_and_provision(info)
    assert again["id"] == first["id"]
    rows = await db.execute_fetchall(
        "SELECT last_login_at FROM auth_identities WHERE provider = 'generic' AND subject = ?", (sub,)
    )
    assert rows[0]["last_login_at"] is not None


@pytest.mark.asyncio
async def test_signup_username_collision(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)

    async def _none(db, base):
        return None

    monkeypatch.setattr(oidc, "pick_unique_username", _none)
    info = UserInfo("google", _uniq("sub"), f"{_uniq()}@ex.com", True, "", [])
    with pytest.raises(OAuthAccessError) as exc:
        await authenticate_and_provision(info)
    assert exc.value.code == "username_collision"
    rows = await db.execute_fetchall("SELECT 1 FROM users WHERE email = ?", (info.email,))
    assert rows == []


@pytest.mark.asyncio
async def test_email_link_blocked_when_ambiguous(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    email = f"{_uniq()}@ex.com"
    # Two trusted accounts share the address (case-insensitively): never link.
    for name, addr in ((_uniq("a"), email), (_uniq("b"), email.upper())):
        await db.execute(
            "INSERT INTO users (username, password_hash, role, email, email_trusted) VALUES (?, '!', 'editor', ?, 1)",
            (name, addr),
        )
    await db.commit()
    with pytest.raises(OAuthAccessError) as exc:
        await authenticate_and_provision(UserInfo("google", _uniq("sub"), email, True, "", []))
    assert exc.value.code == "email_link_blocked"


@pytest.mark.asyncio
async def test_signup_uses_default_role_and_display_name(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    monkeypatch.setattr(settings, "OIDC_DEFAULT_ROLE", "viewer")
    email = f"{_uniq('Carol')}@ex.com".lower()
    user = await authenticate_and_provision(UserInfo("generic", _uniq("sub"), email, False, "Carol C", []))
    assert user["role"] == "viewer"
    assert user["display_name"] == "Carol C"
    assert user["email"] == email
    rows = await db.execute_fetchall("SELECT password_hash FROM users WHERE id = ?", (user["id"],))
    assert rows[0]["password_hash"] == "!"  # SSO-only account, no usable password


# ── exchange_and_resolve ───────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_exchange_unknown_provider(monkeypatch):
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({}))
    with pytest.raises(OAuthAccessError) as exc:
        await exchange_and_resolve("okta", request=None)
    assert exc.value.code == "unknown_provider"
    assert "okta" in exc.value.detail


@pytest.mark.asyncio
async def test_exchange_oauth_error_does_not_leak_detail(monkeypatch, caplog):
    secret_detail = "invalid_client: client_id=g-id at https://idp.internal/token"
    client = _FakeOIDCClient(exc=OAuthError(error="invalid_client", description=secret_detail))
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"google": client}))
    with caplog.at_level("WARNING", logger="app.services.oidc"):
        with pytest.raises(OAuthAccessError) as exc:
            await exchange_and_resolve("google", request=None)
    assert exc.value.code == "oauth_failed"
    assert exc.value.detail == ""
    # Logged for operators, not forwarded to the user.
    assert "idp.internal" in caplog.text


@pytest.mark.asyncio
async def test_exchange_oidc_provider_provisions(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    sub = _uniq("sub")
    email = f"{_uniq()}@ex.com"
    client = _FakeOIDCClient(token={"userinfo": {"sub": sub, "email": email, "name": "Gen"}})
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"generic": client}))
    user = await exchange_and_resolve("generic", request=None)
    assert user["email"] == email
    rows = await db.execute_fetchall(
        "SELECT user_id FROM auth_identities WHERE provider = 'generic' AND subject = ?", (sub,)
    )
    assert rows[0]["user_id"] == user["id"]


@pytest.mark.asyncio
async def test_exchange_github_uses_rest_profile(db, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    gh_id = uuid.uuid4().int % 10**9
    email = f"{_uniq()}@ex.com"
    client = _FakeOIDCClient(
        token={"access_token": "gh-token"},
        github_responses={"user": _FakeResp({"id": gh_id, "email": email, "login": "octo"})},
    )
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"github": client}))
    user = await exchange_and_resolve("github", request=None)
    assert user["email"] == email
    assert client.github.calls == [("user", {"access_token": "gh-token"})]
    rows = await db.execute_fetchall(
        "SELECT user_id FROM auth_identities WHERE provider = 'github' AND subject = ?", (str(gh_id),)
    )
    assert rows[0]["user_id"] == user["id"]


# ── HTTP routes ────────────────────────────────────────────────────────────


@pytest.fixture
async def anon_client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


@pytest.mark.asyncio
async def test_providers_endpoint(anon_client, all_providers, monkeypatch):
    res = await anon_client.get("/api/auth/providers")
    assert res.status_code == 200
    assert [p["id"] for p in res.json()] == ["google", "github", "generic"]

    monkeypatch.setattr(settings, "OIDC_ENABLED", False)
    res = await anon_client.get("/api/auth/providers")
    assert res.json() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/auth/oauth/google/login", "/api/auth/oauth/google/callback"])
async def test_routes_404_when_oidc_disabled(anon_client, monkeypatch, path):
    monkeypatch.setattr(settings, "OIDC_ENABLED", False)
    # Even a configured registry must not be reachable while OIDC is off.
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"google": _FakeOIDCClient()}))
    res = await anon_client.get(path, follow_redirects=False)
    assert res.status_code == 404
    assert res.json()["detail"] == "OIDC is not enabled"


@pytest.mark.asyncio
async def test_login_unknown_provider_404(anon_client, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({}))
    res = await anon_client.get("/api/auth/oauth/okta/login", follow_redirects=False)
    assert res.status_code == 404
    assert res.json()["detail"] == "Unknown provider"


@pytest.mark.asyncio
async def test_full_login_callback_flow_sets_session(anon_client, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example/")
    sub = _uniq("sub")
    email = f"{_uniq()}@ex.com"
    client = _FakeOIDCClient(token={"userinfo": {
        "sub": sub, "email": email, "email_verified": True, "name": "Flow User",
    }})
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"generic": client}))

    res = await anon_client.get(
        "/api/auth/oauth/generic/login", params={"redirect": "/page/Abc12345"}, follow_redirects=False
    )
    assert res.status_code == 302
    assert res.headers["location"].startswith("https://idp.example/authorize")
    # redirect_uri is built from PUBLIC_BASE_URL with the trailing slash trimmed.
    assert client.authorize_calls == ["https://wiki.example/api/auth/oauth/generic/callback"]
    assert "justwiki_oauth" in anon_client.cookies

    res = await anon_client.get("/api/auth/oauth/generic/callback?code=x&state=s", follow_redirects=False)
    assert res.status_code == 303
    assert res.headers["location"] == "/page/Abc12345"
    token = res.cookies["token"]
    # An https PUBLIC_BASE_URL implies Secure cookies even with COOKIE_SECURE off.
    set_cookie = [h for h in res.headers.get_list("set-cookie") if h.startswith("token=")][0]
    assert "secure" in set_cookie.lower() and "httponly" in set_cookie.lower()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as fresh:
        fresh.cookies.set("token", token)
        me = await fresh.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == email


@pytest.mark.asyncio
async def test_login_with_offsite_redirect_falls_back_to_root(anon_client, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    client = _FakeOIDCClient(token={"userinfo": {"sub": _uniq("sub"), "email": f"{_uniq()}@ex.com"}})
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"google": client}))

    await anon_client.get(
        "/api/auth/oauth/google/login", params={"redirect": "//evil.example"}, follow_redirects=False
    )
    res = await anon_client.get("/api/auth/oauth/google/callback", follow_redirects=False)
    assert res.status_code == 303
    assert res.headers["location"] == "/"


@pytest.mark.asyncio
async def test_callback_without_login_session_redirects_home(anon_client, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_ALLOW_SIGNUP", True)
    client = _FakeOIDCClient(token={"userinfo": {"sub": _uniq("sub"), "email": f"{_uniq()}@ex.com"}})
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"google": client}))
    res = await anon_client.get("/api/auth/oauth/google/callback", follow_redirects=False)
    assert res.status_code == 303
    assert res.headers["location"] == "/"
    assert "token" in res.cookies


@pytest.mark.asyncio
async def test_callback_gate_failure_redirects_to_login(anon_client, no_gates, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(settings, "OIDC_ALLOWED_EMAIL_DOMAINS", "corp.example")
    client = _FakeOIDCClient(token={"userinfo": {
        "sub": _uniq("sub"), "email": "x@other.example", "email_verified": True}})
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({"google": client}))
    res = await anon_client.get("/api/auth/oauth/google/callback", follow_redirects=False)
    assert res.status_code == 303
    loc = urlsplit(res.headers["location"])
    assert loc.path == "/login"
    qs = parse_qs(loc.query)
    assert qs["error"] == ["domain_not_allowed"]
    assert "other.example" in qs["detail"][0]
    assert "token" not in res.cookies


@pytest.mark.asyncio
async def test_callback_unknown_provider_redirects_with_error(anon_client, monkeypatch):
    monkeypatch.setattr(settings, "OIDC_ENABLED", True)
    monkeypatch.setattr(oidc, "_oauth", _FakeOAuth({}))
    res = await anon_client.get("/api/auth/oauth/okta/callback", follow_redirects=False)
    assert res.status_code == 303
    assert parse_qs(urlsplit(res.headers["location"]).query)["error"] == ["unknown_provider"]


@pytest.mark.asyncio
async def test_real_authlib_github_login_and_state_mismatch(anon_client, all_providers, monkeypatch):
    """Real authlib client: GitHub's authorize URL is static, so the login
    redirect is built without any network. A callback whose `state` doesn't
    match the session is rejected by authlib before any token request."""
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")

    res = await anon_client.get(
        "/api/auth/oauth/github/login", params={"redirect": "/dash"}, follow_redirects=False
    )
    assert res.status_code == 302
    loc = urlsplit(res.headers["location"])
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == "https://github.com/login/oauth/authorize"
    qs = parse_qs(loc.query)
    assert qs["client_id"] == ["gh-id"]
    assert qs["redirect_uri"] == ["http://localhost:8000/api/auth/oauth/github/callback"]
    assert qs["scope"] == ["read:user user:email"]
    assert qs["response_type"] == ["code"]
    assert qs["state"][0]

    res = await anon_client.get(
        "/api/auth/oauth/github/callback", params={"code": "c", "state": "forged"}, follow_redirects=False
    )
    assert res.status_code == 303
    assert res.headers["location"] == "/login?error=oauth_failed"
    assert "token" not in res.cookies
