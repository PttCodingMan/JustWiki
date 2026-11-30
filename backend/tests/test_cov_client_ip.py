"""client_ip(): which address the rate limiters bucket a request under."""
import pytest
from starlette.requests import Request

from app.config import settings
from app.services.client_ip import client_ip


def _req(headers=None, client=("10.0.0.9", 5555)):
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
    }
    if client is not None:
        scope["client"] = client
    return Request(scope)


@pytest.fixture
def trust_proxy(monkeypatch):
    monkeypatch.setattr(settings, "TRUST_PROXY", True)
    monkeypatch.setattr(settings, "TRUST_PROXY_HOPS", 1)


def test_untrusted_proxy_ignores_forwarding_headers(monkeypatch):
    monkeypatch.setattr(settings, "TRUST_PROXY", False)
    req = _req({"X-Forwarded-For": "1.1.1.1", "X-Real-IP": "2.2.2.2"})
    assert client_ip(req) == "10.0.0.9"


def test_no_client_is_unknown(monkeypatch):
    monkeypatch.setattr(settings, "TRUST_PROXY", False)
    assert client_ip(_req(client=None)) == "unknown"


def test_trusted_proxy_takes_rightmost_hop(trust_proxy):
    # Left entries are client-supplied and forgeable; the rightmost was
    # appended by our own proxy.
    req = _req({"X-Forwarded-For": "6.6.6.6, 203.0.113.5"})
    assert client_ip(req) == "203.0.113.5"


def test_trusted_proxy_multiple_hops(trust_proxy, monkeypatch):
    monkeypatch.setattr(settings, "TRUST_PROXY_HOPS", 2)
    req = _req({"X-Forwarded-For": "6.6.6.6, 198.51.100.7, 10.1.1.1"})
    assert client_ip(req) == "198.51.100.7"


def test_hops_beyond_chain_clamp_to_leftmost(trust_proxy, monkeypatch):
    monkeypatch.setattr(settings, "TRUST_PROXY_HOPS", 5)
    req = _req({"X-Forwarded-For": "198.51.100.7,10.1.1.1"})
    assert client_ip(req) == "198.51.100.7"


@pytest.mark.parametrize("hops", [0, -3])
def test_nonpositive_hops_treated_as_one(trust_proxy, monkeypatch, hops):
    monkeypatch.setattr(settings, "TRUST_PROXY_HOPS", hops)
    req = _req({"X-Forwarded-For": "6.6.6.6, 203.0.113.5"})
    assert client_ip(req) == "203.0.113.5"


def test_blank_forwarded_for_falls_back_to_real_ip(trust_proxy):
    req = _req({"X-Forwarded-For": " , ,", "X-Real-IP": "  192.0.2.44  "})
    assert client_ip(req) == "192.0.2.44"


def test_real_ip_used_when_no_forwarded_for(trust_proxy):
    assert client_ip(_req({"X-Real-IP": "192.0.2.1"})) == "192.0.2.1"


def test_trusted_proxy_without_headers_uses_socket_peer(trust_proxy):
    assert client_ip(_req()) == "10.0.0.9"
    assert client_ip(_req(client=None)) == "unknown"
