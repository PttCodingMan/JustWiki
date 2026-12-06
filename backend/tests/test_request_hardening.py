"""Hardening against cheap requests that cost the server a lot: echoed
validation errors, deep JSON, oversized bodies, plus the response headers and
origin allow-list an exposed instance should have."""
import pytest

from app import main
from app.config import Settings
from app.main import MAX_REQUEST_BODY
from app.routers.media import MAX_UPLOAD_BODY


def _nested_list(depth: int) -> str:
    return "[" * depth + "]" * depth


@pytest.mark.asyncio
async def test_validation_error_does_not_echo_the_request_body(client):
    huge = "a" * (1024 * 1024)
    res = await client.post(
        "/api/auth/login", json={"username": [huge], "password": "x"}
    )
    assert res.status_code == 422
    assert len(res.content) < 2048
    for err in res.json()["detail"]:
        assert "input" not in err
        assert "ctx" not in err
        assert err["loc"] and err["msg"]


@pytest.mark.asyncio
@pytest.mark.parametrize("depth", [1000, 5000])
async def test_deeply_nested_json_is_a_validation_error(client, depth):
    res = await client.post(
        "/api/auth/login",
        content='{"username": %s, "password": "x"}' % _nested_list(depth),
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 422


def test_default_body_cap_is_well_below_the_upload_cap():
    assert MAX_REQUEST_BODY == 20 * 1024 * 1024
    assert MAX_UPLOAD_BODY > 100 * 1024 * 1024


@pytest.mark.asyncio
async def test_json_body_over_the_default_cap_is_rejected(admin_client):
    res = await admin_client.post(
        "/api/pages",
        content=b'{"title": "x", "content_md": "' + b"a" * MAX_REQUEST_BODY + b'"}',
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 413


@pytest.mark.asyncio
async def test_media_upload_may_exceed_the_default_cap(admin_client, auth_client):
    original = (await admin_client.get("/api/settings")).json()["max_upload_mb"]
    await admin_client.put("/api/settings", json={"max_upload_mb": 30})
    try:
        res = await auth_client.post(
            "/api/media/upload",
            files={"file": ("big.txt", b"x" * (MAX_REQUEST_BODY + 1), "text/plain")},
        )
    finally:
        await admin_client.put("/api/settings", json={"max_upload_mb": original})
    assert res.status_code == 201, res.text


@pytest.mark.asyncio
async def test_login_rate_limit_tells_the_client_when_to_retry(client):
    creds = {"username": "nobody-here", "password": "wrong"}
    for _ in range(5):
        await client.post("/api/auth/login", json=creds)
    res = await client.post("/api/auth/login", json=creds)
    assert res.status_code == 429
    assert 1 <= int(res.headers["retry-after"]) <= 60


@pytest.mark.asyncio
async def test_health_answers_head(client):
    res = await client.head("/api/health")
    assert res.status_code == 200


@pytest.mark.asyncio
async def test_isolation_headers_are_set(client):
    res = await client.get("/api/health")
    assert "camera=()" in res.headers["permissions-policy"]
    assert "geolocation=()" in res.headers["permissions-policy"]
    assert res.headers["cross-origin-opener-policy"] == "same-origin"


def _config(**overrides) -> Settings:
    base = dict(
        RUNNING_IN_DOCKER=False,
        COOKIE_SECURE=False,
        PUBLIC_BASE_URL="http://localhost:8000",
        ALLOWED_ORIGINS="",
    )
    return Settings(_env_file=None, **(base | overrides))


def test_dev_instance_allows_localhost_origins():
    config = _config()
    assert "http://localhost:5173" in main.allowed_origins(config)
    assert main.origin_allowed("http://127.0.0.1:8000", config)


def test_exposed_instance_does_not_allow_localhost_origins():
    config = _config(
        PUBLIC_BASE_URL="https://wiki.example.com",
        ALLOWED_ORIGINS="https://wiki.example.com",
    )
    assert main.allowed_origins(config) == {"https://wiki.example.com"}
    assert main.origin_allowed("https://wiki.example.com", config)
    assert not main.origin_allowed("http://localhost:5173", config)
    assert not main.origin_allowed("http://127.0.0.1:8000", config)
    assert not main.origin_allowed(None, config)


def test_docker_quickstart_on_localhost_still_allows_localhost_origins():
    config = _config(RUNNING_IN_DOCKER=True, PUBLIC_BASE_URL="http://localhost:3000")
    assert main.origin_allowed("http://localhost:3000", config)
