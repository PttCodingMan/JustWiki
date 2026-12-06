"""Old URLs of imported pages → the JustWiki page that replaced them.

An import records each page's path in the old wiki (Wiki.js today). A
request for that path then gets a 301 to ``/page/<slug>``, so bookmarks and
links pasted elsewhere keep working after the move. JustWiki's own routes
always win: a path under one of them is never recorded nor looked up.
"""
import re
import unicodedata

import aiosqlite

# First path segments JustWiki serves itself: the frontend routes in
# App.jsx (a test keeps them in step), the built assets, and the API, MCP
# and OpenAPI endpoints. "" is the home page.
RESERVED_SEGMENTS = frozenset({
    "", "login", "public", "unsubscribe", "setup-password", "new", "search", "activity", "graph",
    "admin", "dashboard", "profile", "u", "trash", "reviews", "page",
    "assets", "api", "mcp", "docs", "redoc", "openapi.json",
})

_LOCALE_RE = re.compile(r"^[a-z]{2}(?:-[a-z]{2})?$")


def normalize_old_path(path: str) -> str:
    return unicodedata.normalize("NFC", path).strip("/").lower()


def is_reserved(old_path: str) -> bool:
    return old_path.split("/", 1)[0] in RESERVED_SEGMENTS


def _candidates(old_path: str) -> list[str]:
    """The exact path first, then Wiki.js's locale forms: ``/en/x`` is page
    ``x`` of the default locale (stored at the root), and a bare ``/zh`` is
    that locale's home page."""
    first, _, rest = old_path.partition("/")
    if not _LOCALE_RE.match(first):
        return [old_path]
    return [old_path, f"{first}/{rest or 'home'}", rest or "home"]


async def find_redirect_target(db: aiosqlite.Connection, path: str) -> tuple[int, str] | None:
    """`(page_id, slug)` of the live page an old path was imported as, if any."""
    old_path = normalize_old_path(path)
    if is_reserved(old_path):
        return None
    candidates = _candidates(old_path)
    rows = await db.execute_fetchall(
        "SELECT r.old_path, p.id, p.slug FROM page_redirects r JOIN pages p ON p.id = r.page_id "
        f"WHERE p.deleted_at IS NULL AND r.old_path IN ({','.join('?' * len(candidates))})",
        candidates,
    )
    target_by_path = {r["old_path"]: (r["id"], r["slug"]) for r in rows}
    return next((target_by_path[c] for c in candidates if c in target_by_path), None)
