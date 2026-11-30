"""Dashboard helpers: storage sizing, disk-usage failure, ghcr.io lookup."""
import os

import httpx
import pytest

from app.config import settings
from app.routers import dashboard as dash


# ── Storage helpers ───────────────────────────────────────────────────────


def test_db_size_sums_sidecars_and_ignores_missing(tmp_path, monkeypatch):
    db = tmp_path / "wiki.db"
    db.write_bytes(b"x" * 100)
    (tmp_path / "wiki.db-wal").write_bytes(b"x" * 30)
    # No -shm file: missing sidecars are skipped.
    monkeypatch.setattr(settings, "DB_PATH", str(db))
    assert dash._db_size_bytes() == 130


def test_media_size_missing_dir_is_zero(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path / "nope"))
    assert dash._media_size_bytes() == 0


def test_media_size_walks_subdirs_and_skips_unstatable(tmp_path, monkeypatch):
    media = tmp_path / "media"
    (media / "sub").mkdir(parents=True)
    (media / "a.bin").write_bytes(b"1" * 10)
    (media / "sub" / "b.bin").write_bytes(b"2" * 5)
    # A dangling symlink is listed by os.walk but can't be stat()ed.
    os.symlink(tmp_path / "missing-target", media / "dangling")
    monkeypatch.setattr(settings, "MEDIA_DIR", str(media))
    assert dash._media_size_bytes() == 15


def test_disk_usage_failure_returns_none(monkeypatch):
    def boom(path):
        raise OSError("no such volume")

    monkeypatch.setattr(dash.shutil, "disk_usage", boom)
    assert dash._disk_usage() == (None, None)


@pytest.mark.asyncio
async def test_stats_reports_null_disk_when_unavailable(admin_client, monkeypatch):
    monkeypatch.setattr(dash, "_disk_usage", lambda: (None, None))
    res = await admin_client.get("/api/dashboard/stats")
    assert res.status_code == 200
    assert res.json()["storage"]["disk_total_bytes"] is None
    assert res.json()["storage"]["disk_used_bytes"] is None


# ── ghcr.io latest-version lookup ─────────────────────────────────────────


def _install_transport(monkeypatch, handler):
    """Route the AsyncClient created inside _fetch_latest_version through
    an httpx.MockTransport so no network is touched."""
    real_client = httpx.AsyncClient

    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", factory)


@pytest.fixture
def image(monkeypatch):
    monkeypatch.setattr(settings, "UPDATE_CHECK_IMAGE", "/acme/wiki/")
    return "acme/wiki"


@pytest.mark.asyncio
async def test_fetch_latest_picks_highest_semver(monkeypatch, image):
    seen = []

    def handler(request):
        seen.append(request)
        if request.url.path == "/token":
            return httpx.Response(200, json={"token": "tok123"})
        return httpx.Response(
            200, json={"tags": ["latest", "1.9.0", "1.10.0", "v2.0.0", "1.10.0-rc1", "0.9.9"]}
        )

    _install_transport(monkeypatch, handler)
    assert await dash._fetch_latest_version() == ("ok", "1.10.0")

    token_req, tags_req = seen
    assert token_req.url.params["scope"] == f"repository:{image}:pull"
    assert token_req.url.params["service"] == "ghcr.io"
    assert tags_req.url.path == f"/v2/{image}/tags/list"
    assert tags_req.headers["Authorization"] == "Bearer tok123"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "token_resp, tags_resp",
    [
        (httpx.Response(401), None),
        (httpx.Response(200, json={}), None),
        (httpx.Response(200, json={"token": "t"}), httpx.Response(404)),
        (httpx.Response(200, content=b"not json"), None),
    ],
)
async def test_fetch_latest_reports_failed_on_bad_responses(monkeypatch, image, token_resp, tags_resp):
    def handler(request):
        if request.url.path == "/token":
            return token_resp
        assert tags_resp is not None, "tags endpoint should not be reached"
        return tags_resp

    _install_transport(monkeypatch, handler)
    assert await dash._fetch_latest_version() == ("failed", None)


@pytest.mark.asyncio
async def test_fetch_latest_reports_failed_on_network_error(monkeypatch, image):
    def handler(request):
        raise httpx.ConnectError("unreachable", request=request)

    _install_transport(monkeypatch, handler)
    assert await dash._fetch_latest_version() == ("failed", None)


@pytest.mark.asyncio
@pytest.mark.parametrize("tags", [None, [], ["latest", "dev", "x.y.z", "135f448"]])
async def test_fetch_latest_reports_no_release_without_semver_tags(monkeypatch, image, tags):
    def handler(request):
        if request.url.path == "/token":
            return httpx.Response(200, json={"token": "t"})
        return httpx.Response(200, json={"tags": tags})

    _install_transport(monkeypatch, handler)
    assert await dash._fetch_latest_version() == ("no_release", None)


@pytest.mark.asyncio
async def test_cached_lookup_disabled_and_expiry(monkeypatch):
    calls = []

    async def fake_fetch():
        calls.append(1)
        return "ok", f"1.0.{len(calls)}"

    clock = {"t": 500.0}
    monkeypatch.setattr(dash, "_fetch_latest_version", fake_fetch)
    monkeypatch.setattr(dash, "_LATEST_VERSION_CACHE", None)
    monkeypatch.setattr(dash.time, "monotonic", lambda: clock["t"])

    monkeypatch.setattr(settings, "CHECK_UPDATES", False)
    assert await dash._get_latest_version_cached() == ("disabled", None)
    assert calls == []

    monkeypatch.setattr(settings, "CHECK_UPDATES", True)
    assert await dash._get_latest_version_cached() == ("ok", "1.0.1")
    assert await dash._get_latest_version_cached() == ("ok", "1.0.1")
    clock["t"] += dash._LATEST_VERSION_TTL_SECONDS + 1
    assert await dash._get_latest_version_cached() == ("ok", "1.0.2")
    assert len(calls) == 2
