"""Resolve the originating client IP for rate-limit buckets.

When JustWiki sits behind a reverse proxy, `request.client.host` is the
proxy's address — all real clients collapse into a single bucket and the
rate limiter either no-ops or denies everyone. Enabling TRUST_PROXY
tells us to read the client IP from the header named by
TRUST_PROXY_HEADER (`x-forwarded-for` by default, or `x-real-ip`).

Only that one header is read. A proxy that sets X-Real-IP typically passes
a client-supplied X-Forwarded-For through untouched, so consulting the
other header (or falling back to it) would let a client forge its bucket.
When the configured header is missing or empty we use the socket peer.

For `x-forwarded-for` we take the entry `TRUST_PROXY_HOPS` from the RIGHT,
not the left. The header is `client, proxy1, proxy2, …` and each hop only
appends the address it directly saw, so the trustworthy value is the one
your own proxy appended (rightmost). The left-most entries are supplied by
the client and can be forged — trusting them lets an attacker rotate a
fake IP per request to defeat the login/public rate limiters.

Only enable TRUST_PROXY when a trusted proxy is actually in front of the
app: otherwise anyone can spoof the header and dodge the limiter.
"""
from fastapi import Request

from app.config import settings


def client_ip(request: Request) -> str:
    if settings.TRUST_PROXY:
        value = request.headers.get(settings.TRUST_PROXY_HEADER, "")
        if settings.TRUST_PROXY_HEADER == "x-real-ip":
            value = value.strip()
            if value:
                return value
        else:
            chain = [p.strip() for p in value.split(",") if p.strip()]
            if chain:
                # Take the entry `hops` from the right: index -hops. The
                # rightmost is what our closest trusted proxy observed; going
                # further left crosses into client-controlled territory. Clamp
                # to the leftmost we actually have rather than over-trusting.
                hops = max(1, settings.TRUST_PROXY_HOPS)
                idx = max(0, len(chain) - hops)
                return chain[idx]
    if request.client:
        return request.client.host
    return "unknown"
