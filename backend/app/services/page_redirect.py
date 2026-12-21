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
    "", "login", "public", "unsubscribe", "setup-password", "new", "search", "ask", "activity", "graph",
    "admin", "dashboard", "profile", "u", "trash", "reviews", "page",
    "assets", "api", "mcp", "docs", "redoc", "openapi.json",
    # 靜態網站自己的檔案（app/static_site/snapshot.py 和前端 public/）：別名網址寫成檔案時不能蓋掉它們
    "static-api", "index.html", "404.html", "sitemap.xml", "robots.txt", ".nojekyll",
    "favicon.svg", "favicon.png", "logo.png", "icons.svg", "theme-init.js",
})
MAX_ALIAS_LENGTH = 200
# 一段路徑：不含空白、查詢字串、錨點和反斜線；`.` 與 `..` 另外擋
_ALIAS_SEGMENT_RE = re.compile(r"^[^\s?#\\%]+$")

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


class AliasError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def clean_alias(raw: str) -> str:
    """The stored form of an alias path, or AliasError when it can't be one."""
    old_path = normalize_old_path(raw.strip())
    segments = old_path.split("/")
    if (
        not old_path
        or len(old_path) > MAX_ALIAS_LENGTH
        or any(seg in ("", ".", "..") or not _ALIAS_SEGMENT_RE.match(seg) for seg in segments)
    ):
        raise AliasError("alias_invalid")
    if is_reserved(old_path):
        raise AliasError("alias_reserved")
    return old_path


async def list_aliases(db: aiosqlite.Connection, page_id: int) -> list[str]:
    rows = await db.execute_fetchall(
        "SELECT old_path FROM page_redirects WHERE page_id = ? ORDER BY old_path", (page_id,)
    )
    return [f"/{r['old_path']}" for r in rows]


async def add_alias(db: aiosqlite.Connection, page_id: int, raw: str) -> str:
    """Record `raw` as an alias of the page; AliasError("alias_taken") when another page has it.
    Does not commit."""
    old_path = clean_alias(raw)
    rows = await db.execute_fetchall("SELECT page_id FROM page_redirects WHERE old_path = ?", (old_path,))
    if rows and rows[0]["page_id"] != page_id:
        raise AliasError("alias_taken")
    if not rows:
        await db.execute("INSERT INTO page_redirects (old_path, page_id) VALUES (?, ?)", (old_path, page_id))
    return f"/{old_path}"


async def remove_alias(db: aiosqlite.Connection, page_id: int, raw: str) -> bool:
    """Whether the alias was the page's and is now gone. Does not commit."""
    cursor = await db.execute(
        "DELETE FROM page_redirects WHERE old_path = ? AND page_id = ?", (normalize_old_path(raw), page_id)
    )
    return cursor.rowcount > 0
