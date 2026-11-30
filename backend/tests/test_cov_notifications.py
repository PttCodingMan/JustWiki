"""Notification service internals (address resolution, IP pinning, webhook
fan-out and dispatch) plus the notification mark-read and webhook update
endpoints.

DNS is never touched: `socket.getaddrinfo` / `_resolve` are stubbed, and
outbound HTTP goes through an httpx.MockTransport.
"""
import asyncio
import ipaddress
import json
import socket

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.main import app
from app.services import notifications as notif


def _addrinfo(*hosts):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (h, 0)) for h in hosts]


# ── _resolve / validate_webhook_url ──────────────────────────────────────


def test_resolve_strips_scope_and_skips_unparseable(monkeypatch):
    monkeypatch.setattr(
        notif.socket, "getaddrinfo", lambda host, port: _addrinfo("fe80::1%eth0", "bogus", "93.184.216.34")
    )
    assert notif._resolve("x") == [
        ipaddress.ip_address("fe80::1"),
        ipaddress.ip_address("93.184.216.34"),
    ]


def test_resolve_raises_when_nothing_usable(monkeypatch):
    monkeypatch.setattr(notif.socket, "getaddrinfo", lambda host, port: _addrinfo("bogus"))
    with pytest.raises(OSError, match="no usable address"):
        notif._resolve("x")


def test_validate_rejects_missing_host():
    with pytest.raises(ValueError, match="must include a host"):
        notif.validate_webhook_url("http:///just-a-path")


def test_validate_allows_unresolvable_host(monkeypatch):
    def fail(host, port):
        raise socket.gaierror("temporary failure")

    monkeypatch.setattr(notif.socket, "getaddrinfo", fail)
    notif.validate_webhook_url("https://not-resolvable.invalid/hook")  # no raise


def test_validate_rejects_name_resolving_to_private(monkeypatch):
    monkeypatch.setattr(
        notif.socket, "getaddrinfo", lambda host, port: _addrinfo("93.184.216.34", "10.0.0.7")
    )
    with pytest.raises(ValueError, match="private/loopback"):
        notif.validate_webhook_url("https://mixed.example/hook")


# ── _pin_to_public_ip ────────────────────────────────────────────────────


def _stub_resolve(monkeypatch, mapping):
    def fake(host):
        if host not in mapping:
            raise OSError("NXDOMAIN")
        return [ipaddress.ip_address(a) for a in mapping[host]]

    monkeypatch.setattr(notif, "_resolve", fake)


@pytest.mark.parametrize("url", ["ftp://hooks.example/x", "http:///nohost"])
def test_pin_rejects_invalid_urls(url):
    with pytest.raises(ValueError, match="invalid webhook URL"):
        notif._pin_to_public_ip(url)


def test_pin_fails_closed_on_unresolvable(monkeypatch):
    _stub_resolve(monkeypatch, {})
    with pytest.raises(ValueError, match="cannot resolve"):
        notif._pin_to_public_ip("https://gone.example/x")


def test_pin_rejects_rebinding_to_private(monkeypatch):
    _stub_resolve(monkeypatch, {"rebind.example": ["93.184.216.34", "169.254.169.254"]})
    with pytest.raises(ValueError, match="non-public address"):
        notif._pin_to_public_ip("https://rebind.example/x")


def test_pin_https_with_port_keeps_host_and_sni(monkeypatch):
    _stub_resolve(monkeypatch, {"hooks.example": ["93.184.216.34"]})
    pinned, headers, ext = notif._pin_to_public_ip("https://hooks.example:8443/p?q=1#f")
    assert pinned == "https://93.184.216.34:8443/p?q=1#f"
    assert headers == {"Host": "hooks.example:8443"}
    assert ext == {"sni_hostname": "hooks.example"}


def test_pin_http_ipv6(monkeypatch):
    _stub_resolve(monkeypatch, {"v6.example": ["2606:4700::1111"]})
    pinned, headers, ext = notif._pin_to_public_ip("http://v6.example/hook")
    assert pinned == "http://[2606:4700::1111]/hook"
    assert headers == {"Host": "v6.example"}
    assert ext == {}


def test_pin_ipv6_literal_host_header_is_bracketed(monkeypatch):
    _stub_resolve(monkeypatch, {"2606:4700::1111": ["2606:4700::1111"]})
    _, headers, _ = notif._pin_to_public_ip("http://[2606:4700::1111]:81/h")
    assert headers == {"Host": "[2606:4700::1111]:81"}


# ── _post_many / _post_one ───────────────────────────────────────────────


@pytest.mark.asyncio
async def test_post_many_pins_skips_rejected_and_swallows_errors(monkeypatch):
    _stub_resolve(
        monkeypatch,
        {
            "ok.example": ["93.184.216.34"],
            "down.example": ["93.184.216.35"],
            "internal.example": ["10.1.2.3"],
        },
    )
    seen = []

    def handler(request):
        seen.append(request)
        if request.url.host == "93.184.216.35":
            raise httpx.ConnectError("refused", request=request)
        return httpx.Response(204)

    real_client = httpx.AsyncClient
    client_kwargs = {}

    def factory(*args, **kwargs):
        client_kwargs.update(kwargs)
        kwargs["transport"] = httpx.MockTransport(handler)
        return real_client(*args, **kwargs)

    monkeypatch.setattr(notif.httpx, "AsyncClient", factory)

    payload = {"event": "page.updated", "page": {"id": 1}}
    await notif._post_many(
        ["https://ok.example/hook", "http://down.example/h", "http://internal.example/h"],
        payload,
    )

    assert client_kwargs["follow_redirects"] is False
    hosts = sorted(r.url.host for r in seen)
    assert hosts == ["93.184.216.34", "93.184.216.35"]  # internal never contacted
    ok = next(r for r in seen if r.url.host == "93.184.216.34")
    assert ok.url.path == "/hook"
    assert ok.headers["host"] == "ok.example"
    assert ok.extensions.get("sni_hostname") == "ok.example"
    assert json.loads(ok.content) == payload


# ── _fire_webhooks event filtering ───────────────────────────────────────


@pytest.mark.asyncio
async def test_fire_webhooks_filters_by_event_and_active(db, monkeypatch):
    rows = [
        ("cov-hook-match", "http://93.184.216.34/match", "page.created, page.updated", 1),
        ("cov-hook-star", "http://93.184.216.34/star", "*", 1),
        ("cov-hook-other", "http://93.184.216.34/other", "page.deleted", 1),
        ("cov-hook-off", "http://93.184.216.34/off", "page.updated", 0),
        ("cov-hook-empty", "http://93.184.216.34/empty", "", 1),
    ]
    for r in rows:
        await db.execute(
            "INSERT INTO webhooks (name, url, events, is_active) VALUES (?, ?, ?, ?)", r
        )
    await db.commit()

    calls = []

    async def fake_post_many(urls, payload):
        calls.append((urls, payload))

    monkeypatch.setattr(notif, "_post_many", fake_post_many)
    try:
        payload = {"event": "page.updated"}
        await notif._fire_webhooks(db, "page.updated", payload)
        await asyncio.sleep(0)  # let the fire-and-forget task run
        assert len(calls) == 1
        urls, sent = calls[0]
        mine = {u for u in urls if "93.184.216.34" in u}
        assert mine == {"http://93.184.216.34/match", "http://93.184.216.34/star"}
        assert sent is payload

        # No matching hook → no task scheduled.
        calls.clear()
        await db.execute("UPDATE webhooks SET is_active = 0 WHERE name NOT LIKE 'cov-hook-%'")
        await db.execute("UPDATE webhooks SET is_active = 0 WHERE name = 'cov-hook-star'")
        await db.commit()
        await notif._fire_webhooks(db, "page.review_due", {})
        await asyncio.sleep(0)
        assert calls == []
    finally:
        await db.execute("DELETE FROM webhooks WHERE name LIKE 'cov-hook-%'")
        await db.commit()


# ── Notification endpoints ───────────────────────────────────────────────


async def _user_client(db, username):
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        (username, hash_password("pw")),
    )
    await db.commit()
    uid = (await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,)))[0]["id"]
    token = create_token(uid, username, "editor")
    return uid, AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )


@pytest.mark.asyncio
async def test_mark_single_notification_read(db):
    uid, alice = await _user_client(db, "cov-notif-alice")
    other_id, bob = await _user_client(db, "cov-notif-bob")
    try:
        cur = await db.execute(
            "INSERT INTO notifications (user_id, event, metadata) VALUES (?, 'page.updated', '{}')",
            (uid,),
        )
        mine = cur.lastrowid
        cur = await db.execute(
            "INSERT INTO notifications (user_id, event, metadata) VALUES (?, 'page.updated', '{}')",
            (uid,),
        )
        second = cur.lastrowid
        await db.commit()

        # Someone else can't mark (or probe) it.
        res = await bob.post(f"/api/notifications/{mine}/read")
        assert res.status_code == 404
        res = await alice.post("/api/notifications/99999999/read")
        assert res.status_code == 404

        res = await alice.post(f"/api/notifications/{mine}/read")
        assert res.status_code == 200 and res.json() == {"ok": True}

        listing = (await alice.get("/api/notifications")).json()
        by_id = {i["id"]: i for i in listing["items"]}
        assert by_id[mine]["read_at"] is not None
        assert by_id[second]["read_at"] is None
        assert listing["unread_count"] == 1
        unread = (await alice.get("/api/notifications?unread_only=true")).json()
        assert [i["id"] for i in unread["items"]] == [second]
    finally:
        await alice.aclose()
        await bob.aclose()
        await db.execute(
            "DELETE FROM users WHERE username IN ('cov-notif-alice', 'cov-notif-bob')"
        )
        await db.commit()


# ── Webhook update endpoint ──────────────────────────────────────────────


@pytest.mark.asyncio
async def test_update_webhook_fields(admin_client, db):
    created = await admin_client.post(
        "/api/webhooks",
        json={"name": "cov-hook-upd", "url": "http://93.184.216.34/a", "events": "page.created"},
    )
    assert created.status_code == 201, created.text
    hook_id = created.json()["id"]
    try:
        res = await admin_client.put(
            f"/api/webhooks/{hook_id}",
            json={"name": "cov-hook-renamed", "url": "https://93.184.216.34/b",
                  "events": "*", "is_active": False},
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["url"] == "https://93.184.216.34/b"
        assert body["events"] == "*"
        assert body["is_active"] == 0
        assert body["name"] == "cov-hook-renamed"

        res = await admin_client.put(f"/api/webhooks/{hook_id}", json={"is_active": True})
        assert res.json()["is_active"] == 1

        # Private target rejected on update; stored URL unchanged.
        res = await admin_client.put(
            f"/api/webhooks/{hook_id}", json={"url": "http://127.0.0.1/steal"}
        )
        assert res.status_code == 400
        res = await admin_client.put(f"/api/webhooks/{hook_id}", json={})
        assert res.status_code == 200
        assert res.json()["url"] == "https://93.184.216.34/b"

        res = await admin_client.put("/api/webhooks/99999999", json={"name": "x"})
        assert res.status_code == 404
    finally:
        await admin_client.delete(f"/api/webhooks/{hook_id}")
