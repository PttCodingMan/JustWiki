"""Versioned schema migrations for JustWiki.

Why not Alembic: JustWiki's core pitch is "single SQLite file, no external
deps." Alembic would add a CLI, a versions/ directory, an alembic.ini, and a
separate `alembic upgrade head` step in every deploy — extra weight that buys
us very little on a schema this small. Instead we keep the work in-process:
migrations are plain async functions in this module, identified by a
monotonically increasing integer version, recorded in `schema_migrations`,
and run once on startup by init_db().

Ground rules:
  * Append-only. Never renumber or rewrite a shipped migration — existing
    deployments have already recorded the version.
  * Each migration must be idempotent at the SQL level (IF NOT EXISTS, column
    probes, etc.) so partial re-runs are safe if a crash happens mid-run.
  * Use `run_migrations` as the single entry point. It returns the list of
    versions applied in this invocation; callers can use that signal to
    decide whether expensive follow-up work (full-text rebuild etc.) is
    needed.
"""
import hashlib
import html
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Awaitable, Callable

import aiosqlite

from app.services.page_slug import new_page_slug, rewrite_page_slugs

logger = logging.getLogger(__name__)

MigrationFn = Callable[[aiosqlite.Connection], Awaitable[None]]
Migration = tuple[int, str, MigrationFn]


async def _column_exists(db: aiosqlite.Connection, table: str, col: str) -> bool:
    # PRAGMA doesn't accept bind params for the table name, so quote the
    # identifier defensively. Today every caller passes a hard-coded literal,
    # but quoting blocks injection if a future caller ever feeds user input.
    safe = table.replace('"', '""')
    rows = await db.execute_fetchall(f'PRAGMA table_info("{safe}")')
    return any(r["name"] == col for r in rows)


# ── Migration functions ────────────────────────────────────────────────────
# New migrations go at the bottom. Never renumber or edit a shipped migration.


async def _m001_user_profile_columns(db: aiosqlite.Connection) -> None:
    if not await _column_exists(db, "users", "display_name"):
        await db.execute("ALTER TABLE users ADD COLUMN display_name TEXT DEFAULT ''")
    if not await _column_exists(db, "users", "email"):
        await db.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT ''")


async def _m002_user_soft_delete(db: aiosqlite.Connection) -> None:
    if not await _column_exists(db, "users", "deleted_at"):
        await db.execute("ALTER TABLE users ADD COLUMN deleted_at TIMESTAMP")
    if not await _column_exists(db, "users", "original_username"):
        await db.execute("ALTER TABLE users ADD COLUMN original_username TEXT")


async def _m003_page_version_counter(db: aiosqlite.Connection) -> None:
    if not await _column_exists(db, "pages", "version"):
        await db.execute(
            "ALTER TABLE pages ADD COLUMN version INTEGER NOT NULL DEFAULT 1"
        )


async def _m004_page_soft_delete(db: aiosqlite.Connection) -> None:
    if not await _column_exists(db, "pages", "deleted_at"):
        await db.execute("ALTER TABLE pages ADD COLUMN deleted_at TIMESTAMP")


async def _m005_page_is_public(db: aiosqlite.Connection) -> None:
    if not await _column_exists(db, "pages", "is_public"):
        await db.execute(
            "ALTER TABLE pages ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0"
        )


async def _m006_auth_identities(db: aiosqlite.Connection) -> None:
    """Create auth_identities table to record OIDC / LDAP bindings.

    Fresh DBs already have it from SCHEMA_SQL; this migration handles upgrades
    where the CREATE TABLE would otherwise never run. The index is declared
    inside SCHEMA_SQL for fresh DBs but only gets created here for upgrades —
    without it, ON DELETE CASCADE becomes a full-table scan per user delete.
    """
    await db.execute(
        """
        CREATE TABLE IF NOT EXISTS auth_identities (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider      TEXT    NOT NULL,
            subject       TEXT    NOT NULL,
            email         TEXT,
            created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_login_at TIMESTAMP,
            UNIQUE (provider, subject)
        )
        """
    )
    await db.execute(
        "CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id)"
    )


async def _m007_groups_ldap_dn(db: aiosqlite.Connection) -> None:
    """Add `ldap_dn` to `groups` so LDAP-mirrored groups can be reconciled.

    A group with ldap_dn IS NOT NULL is considered fully managed by the LDAP
    sync loop — user additions/removals during sync only touch those rows;
    manually-created groups (ldap_dn IS NULL) are never pruned.
    """
    if not await _column_exists(db, "groups", "ldap_dn"):
        await db.execute("ALTER TABLE groups ADD COLUMN ldap_dn TEXT")
        # SQLite can't add UNIQUE via ALTER. A partial unique index is the
        # idiomatic workaround and matches the semantics we want: only non-NULL
        # DNs must be unique (multiple manual groups with NULL dn are fine).
        await db.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_ldap_dn "
            "ON groups(ldap_dn) WHERE ldap_dn IS NOT NULL"
        )


async def _m008_api_tokens_extend(db: aiosqlite.Connection) -> None:
    """Extend api_tokens with prefix / expires_at / revoked_at.

    The earlier shape only tracked the hash and a `last_used` timestamp. The
    three new columns let the UI show a non-revealing identifier, let tokens
    expire automatically (30-day default), and let users revoke without
    losing the audit trail. All three are nullable so existing rows (if any)
    keep working — they'll read as "never expires, never revoked, no prefix".
    """
    if not await _column_exists(db, "api_tokens", "prefix"):
        await db.execute("ALTER TABLE api_tokens ADD COLUMN prefix TEXT")
    if not await _column_exists(db, "api_tokens", "expires_at"):
        await db.execute("ALTER TABLE api_tokens ADD COLUMN expires_at TIMESTAMP")
    if not await _column_exists(db, "api_tokens", "revoked_at"):
        await db.execute("ALTER TABLE api_tokens ADD COLUMN revoked_at TIMESTAMP")


async def _m009_page_type(db: aiosqlite.Connection) -> None:
    """Add `page_type` to pages so viewer can branch by rendering strategy.

    Value is a free-form TEXT (not CHECK-constrained) so we can introduce new
    types purely in Python (Pydantic Literal does the validation). Default
    'document' matches the pre-existing behavior for every row on upgrade.
    """
    if not await _column_exists(db, "pages", "page_type"):
        await db.execute(
            "ALTER TABLE pages ADD COLUMN page_type TEXT NOT NULL DEFAULT 'document'"
        )


async def _m010_site_settings(db: aiosqlite.Connection) -> None:
    """Create site_settings for branding overrides and the home-page slug.

    Key/value rather than columns so new knobs land without an ALTER. Reads
    fall back to the in-code DEFAULT_SETTINGS map (see routers/settings.py),
    so an absent row simply means "use the built-in default".
    """
    await db.execute(
        """
        CREATE TABLE IF NOT EXISTS site_settings (
            key        TEXT PRIMARY KEY,
            value      TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        """
    )


async def _m011_mindmap_layout(db: aiosqlite.Connection) -> None:
    """Add `mindmap_layout` to pages so authors can pick LR / RL / Radial.

    Nullable TEXT — NULL means "use the frontend default" (`'lr'`), so legacy
    rows render unchanged. Validation is enforced by Pydantic Literal in
    schemas.MindmapLayout, not at the DB layer (matches `page_type`).
    """
    if not await _column_exists(db, "pages", "mindmap_layout"):
        await db.execute("ALTER TABLE pages ADD COLUMN mindmap_layout TEXT")


async def _m012_user_bio(db: aiosqlite.Connection) -> None:
    """Add `bio` to users so each profile can carry a short markdown self-intro.

    NOT NULL DEFAULT '' so existing rows backfill cleanly and the API never
    has to disambiguate "no bio set" from "bio cleared".
    """
    if not await _column_exists(db, "users", "bio"):
        await db.execute("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''")


async def _m013_user_is_active(db: aiosqlite.Connection) -> None:
    """Add `is_active` to users so an account can be suspended without deleting.

    NOT NULL DEFAULT 1 so every existing user stays enabled after the upgrade.
    A deactivated user (is_active=0) is rejected at login and on every
    credential check, but the row (and their content/history) is untouched —
    distinct from soft-delete, which tombstones the account.
    """
    if not await _column_exists(db, "users", "is_active"):
        await db.execute(
            "ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"
        )


# Slugs minted before IDs switched to [A-Za-z0-9] were 8-char hex; those are
# already opaque, so the migration leaves them alone.
_HEX_SLUG_RE = re.compile(r"[0-9a-f]{8}")


async def _rewrite_text_column(
    db: aiosqlite.Connection, table: str, column: str, slug_map: dict[str, str]
) -> None:
    rows = await db.execute_fetchall(f"SELECT id, {column} AS body FROM {table}")
    for row in rows:
        body = row["body"] or ""
        rewritten = rewrite_page_slugs(body, slug_map)
        if rewritten != body:
            await db.execute(
                f"UPDATE {table} SET {column} = ? WHERE id = ?", (rewritten, row["id"])
            )


async def _m014_hex_page_slugs(db: aiosqlite.Connection) -> None:
    pages = await db.execute_fetchall("SELECT id, slug FROM pages")
    taken = {p["slug"] for p in pages}
    slug_map: dict[str, str] = {}
    for page in pages:
        if _HEX_SLUG_RE.fullmatch(page["slug"]):
            continue
        new_slug = new_page_slug()
        while new_slug in taken:
            new_slug = new_page_slug()
        taken.add(new_slug)
        slug_map[page["slug"]] = new_slug
        await db.execute("UPDATE pages SET slug = ? WHERE id = ?", (new_slug, page["id"]))
        await db.execute(
            "UPDATE activity_log SET metadata = json_set(metadata, '$.slug', ?) "
            "WHERE target_type = 'page' AND target_id = ? AND json_valid(metadata) "
            "AND json_extract(metadata, '$.slug') IS NOT NULL",
            (new_slug, page["id"]),
        )
        await db.execute(
            "UPDATE notifications SET metadata = json_set(metadata, '$.slug', ?) "
            "WHERE page_id = ? AND json_valid(metadata) "
            "AND json_extract(metadata, '$.slug') IS NOT NULL",
            (new_slug, page["id"]),
        )
    if not slug_map:
        return

    for table, column in (
        ("pages", "content_md"),
        ("page_versions", "content_md"),
        ("templates", "content_md"),
        ("comments", "content"),
    ):
        await _rewrite_text_column(db, table, column, slug_map)

    home = await db.execute_fetchall(
        "SELECT value FROM site_settings WHERE key = 'home_page_slug'"
    )
    if home and home[0]["value"] in slug_map:
        await db.execute(
            "UPDATE site_settings SET value = ? WHERE key = 'home_page_slug'",
            (slug_map[home[0]["value"]],),
        )


async def _m015_user_session_security(db: aiosqlite.Connection) -> None:
    """Add `sessions_revoked_at` and `email_trusted` to users.

    `sessions_revoked_at` (unix seconds) is set on password change, admin
    reset and deactivation; session JWTs issued before it are rejected. NULL
    for every existing user, so the upgrade itself logs nobody out.

    `email_trusted` records whether the email was set by an admin / directory
    (1) or typed by the user on their own profile (0). SSO only auto-links a
    new identity to an existing account by email when the email is trusted,
    so a user can't claim someone else's address and capture their first SSO
    login. Existing rows default to trusted to keep current linking behaviour.
    """
    if not await _column_exists(db, "users", "sessions_revoked_at"):
        await db.execute("ALTER TABLE users ADD COLUMN sessions_revoked_at INTEGER")
    if not await _column_exists(db, "users", "email_trusted"):
        await db.execute(
            "ALTER TABLE users ADD COLUMN email_trusted INTEGER NOT NULL DEFAULT 1"
        )


async def _m016_acl_manage_permission(db: aiosqlite.Connection) -> None:
    """Allow `manage` in page_acl.permission.

    SQLite can't alter a CHECK constraint, so rebuild the table when its
    stored DDL predates `manage` (fresh databases already have it). Existing
    rows are copied unchanged: `write` keeps meaning "edit content"; only
    admins can manage pages in a restricted space until they grant `manage`.
    """
    rows = await db.execute_fetchall(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'page_acl'"
    )
    if not rows or "'manage'" in (rows[0]["sql"] or ""):
        return
    await db.execute("ALTER TABLE page_acl RENAME TO page_acl_old")
    await db.execute(
        """CREATE TABLE page_acl (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            page_id        INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
            principal_type TEXT    NOT NULL CHECK (principal_type IN ('user', 'group')),
            principal_id   INTEGER NOT NULL,
            permission     TEXT    NOT NULL CHECK (permission IN ('read', 'write', 'manage')),
            UNIQUE (page_id, principal_type, principal_id)
        )"""
    )
    await db.execute(
        "INSERT INTO page_acl (id, page_id, principal_type, principal_id, permission) "
        "SELECT id, page_id, principal_type, principal_id, permission FROM page_acl_old"
    )
    await db.execute("DROP TABLE page_acl_old")
    await db.execute("CREATE INDEX IF NOT EXISTS idx_page_acl_page ON page_acl(page_id)")
    await db.execute(
        "CREATE INDEX IF NOT EXISTS idx_page_acl_principal "
        "ON page_acl(principal_type, principal_id)"
    )


async def _m017_api_token_scope(db: aiosqlite.Connection) -> None:
    """Add `scope` to api_tokens: 'read' tokens may only make safe requests.

    Every existing token was a full-power token, so they default to 'write'.
    """
    if not await _column_exists(db, "api_tokens", "scope"):
        await db.execute(
            "ALTER TABLE api_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'write' "
            "CHECK (scope IN ('read', 'write'))"
        )


# Sections that the first-launch welcome pages carried while JustWiki had a
# built-in AI chat, paired with the MCP section the seeds carry now. The
# text is frozen here on purpose: later edits to app/seed/ must not change
# what this migration matches.
_AI_CHAT_WELCOME_SECTIONS = (
    (
        "## AI Chat (Optional)\n"
        "\n"
        "Set `AI_ENABLED=true` to reveal the **AI Assistant** in the sidebar:\n"
        "\n"
        "- **RAG retrieval** — answers use your wiki as the knowledge source, with citations to the pages used\n"
        "- **Permission-aware** — the model can only retrieve pages the calling user is allowed to read\n"
        "- **Bring your own model** — any OpenAI-compatible endpoint works (OpenAI, Gemini, Ollama, Groq, DeepSeek, …)",
        "## AI Tools (MCP)\n"
        "\n"
        "JustWiki serves an MCP server at `/mcp`, so AI tools such as Claude Code or Cursor can search, read and edit the wiki directly:\n"
        "\n"
        "- **Uses your API token** — create one under **Profile → API Tokens** and send it as `Authorization: Bearer jwk_…`; a read-only token is enough for lookups\n"
        "- **Permission-aware** — tools run as the token's owner and only see pages that user can read",
    ),
    (
        "## AI 問答（可選功能）\n"
        "\n"
        "啟用 `AI_ENABLED=true` 後，側邊欄會出現 **AI 助理**：\n"
        "\n"
        "- **RAG 檢索** — 以 wiki 頁面為知識來源，回答底部會列出引用的頁面\n"
        "- **權限敏感** — 模型只能讀到你本人有權閱讀的頁面，不會越權洩漏\n"
        "- **自選模型** — 相容於任何 OpenAI 介面的服務（OpenAI、Gemini、Ollama、Groq、DeepSeek 等）",
        "## AI 工具（MCP）\n"
        "\n"
        "JustWiki 在 `/mcp` 提供 MCP 伺服器，讓 Claude Code、Cursor 等 AI 工具直接搜尋、閱讀與編輯 wiki：\n"
        "\n"
        "- **用 API Token 驗證** — 在 **個人資料 → API Tokens** 建立後，以 `Authorization: Bearer jwk_…` 送出；只需要查資料時用唯讀 token 即可\n"
        "- **權限敏感** — 工具以 token 擁有者的身分執行，只看得到他有權閱讀的頁面",
    ),
    (
        "## AI Q&A\n\n### RAG Retrieval\n### Permission-aware\n### Bring-Your-Own Model",
        "## AI Tools (MCP)\n\n### MCP Server at /mcp\n### Permission-aware\n### Claude Code / Cursor",
    ),
    (
        "## AI 問答\n\n### RAG 檢索\n### 權限敏感\n### 自選模型",
        "## AI 工具（MCP）\n\n### /mcp 伺服器\n### 權限敏感\n### Claude Code / Cursor",
    ),
)

# A section only counts as untouched when it stands alone: it starts a line
# and is followed by a blank line or the end of the page. That way a section
# someone extended (say, an extra bullet or mindmap node) is left alone.
_AI_CHAT_WELCOME_PATTERNS = tuple(
    (re.compile(r"(?:^|(?<=\n))" + re.escape(old) + r"(?=\n\n|\n?\Z)"), new)
    for old, new in _AI_CHAT_WELCOME_SECTIONS
)


async def _m018_welcome_ai_chat_to_mcp(db: aiosqlite.Connection) -> None:
    """Replace the retired AI chat section in the seeded welcome pages.

    The built-in AI chat was removed in favour of the MCP server, but the
    welcome pages and feature mindmaps a wiki was seeded with still tell
    people to set `AI_ENABLED=true`. Swap each section for the MCP one, but
    only where it still reads exactly as seeded; anything a person edited
    is theirs and stays as it is.

    Each rewritten page gets a normal versioned edit (the old content is
    snapshotted into page_versions and `pages.version` bumps) so the change
    shows up in its history and can be reverted.

    init_db only rebuilds the search index when it is empty, so the pages
    are re-indexed here. search_index is created after migrations run, so
    on a database that doesn't have it yet there is nothing to update: it
    starts empty and init_db fills it from the new content.
    """
    from app.services.search import rebuild_search_index

    has_index = bool(await db.execute_fetchall(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_index'"
    ))
    rows = await db.execute_fetchall(
        "SELECT id, title, content_md, version, deleted_at FROM pages "
        "WHERE content_md LIKE '%## AI %'"
    )
    rewritten = 0
    for row in rows:
        old_content = row["content_md"] or ""
        content = old_content
        for pattern, new in _AI_CHAT_WELCOME_PATTERNS:
            content = pattern.sub(lambda _m, new=new: new, content, count=1)
        if content == old_content:
            continue
        await db.execute(
            """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
               SELECT ?, ?, ?, NULL, COALESCE(MAX(version_num), 0) + 1
               FROM page_versions WHERE page_id = ?""",
            (row["id"], row["title"], old_content, row["id"]),
        )
        await db.execute(
            "UPDATE pages SET content_md = ?, version = ?, updated_at = CURRENT_TIMESTAMP "
            "WHERE id = ?",
            (content, row["version"] + 1, row["id"]),
        )
        # Pages in the trash are not indexed; restoring one re-indexes it.
        if has_index and row["deleted_at"] is None:
            await rebuild_search_index(db, row["id"], row["title"], content)
        rewritten += 1
    if rewritten:
        logger.info("Replaced the AI chat section on %d welcome page(s)", rewritten)


_MINDMAP_LAYOUTS = ("lr", "rl", "radial")


def _mindmap_page_to_block(content: str, title: str, layout: str | None) -> str:
    """Wrap a mindmap page's outline in the ```mindmap fence articles use.

    A mindmap page drew its root from the page title unless the outline
    opened with its only `#` heading (see frontend lib/mindmap.js). A fence
    has no title, so in that case the title is written in as the `#` root
    and any existing `#` headings move one level down; the tree stays the
    same because levels are relative to the shallowest heading.
    """
    from markdown_it import MarkdownIt

    tokens = MarkdownIt("commonmark").parse(content or "")
    headings = [
        (int(tok.tag[1]), tok.map, tokens[i + 1].content)
        for i, tok in enumerate(tokens)
        if tok.type == "heading_open" and tokens[i + 1].content.strip()
    ]
    h1_count = sum(1 for level, _, _ in headings if level == 1)
    owns_root = bool(headings) and headings[0][0] == 1 and h1_count == 1

    body = (content or "").strip("\n")
    if not owns_root and title.strip():
        lines = body.split("\n")
        if h1_count:
            # 由後往前改，前面標題的行號才不會被位移
            for level, (start, end), text in reversed(headings):
                lines[start:end] = [f"{'#' * min(level + 1, 6)} {text}"]
        body = f"# {title.strip()}\n\n" + "\n".join(lines).strip("\n")

    longest_run = max((len(run) for run in re.findall(r"`+", body)), default=0)
    fence = "`" * max(3, longest_run + 1)
    layout = layout if layout in _MINDMAP_LAYOUTS else "lr"
    return f"{fence}mindmap {layout}\n{body}\n{fence}\n"


# The welcome pages told people to pick the Mindmap page type when creating a
# page. `{example}` is the seeded wikilink to the feature mindmap, whose slug
# differs per wiki.
_PAGE_TYPES_WELCOME_SECTIONS = (
    (
        "## Page Types\n\n"
        "Beyond plain Markdown document pages, JustWiki supports other page types:\n\n"
        "- **Mindmap** — renders Markdown headings or bullet lists into a left-to-right mindmap "
        "on the fly; readers can switch color palettes\n\n"
        "When creating a page, toggle **📄 Document / 🧠 Mindmap** at the top. "
        "Example: {example}",
        "## Mindmaps\n\nType `/mindmap` in the editor to drop a mindmap into any page: "
        "write headings or bullets, pick a layout, and it is drawn right inside the article. "
        "Click it in the editor to change it. Example: {example}",
    ),
    (
        "## 頁面類型\n\n"
        "除了一般的 Markdown 文件頁面，JustWiki 也支援其他頁面類型：\n\n"
        "- **Mindmap（心智圖）** — 把 Markdown 標題或項目清單即時渲染成左右分支的心智圖，"
        "讀者可以切換不同配色方案\n\n"
        "建立頁面時從上方的 **📄 Document / 🧠 Mindmap** 切換即可。範例：{example}",
        "## 心智圖\n\n在編輯器打 `/mindmap` 就能在任何頁面放進心智圖：用標題或清單寫內容、"
        "選好版面，圖會直接畫在文章裡；在編輯器點圖即可修改。範例：{example}",
    ),
)

# Same "untouched section" rule as _AI_CHAT_WELCOME_PATTERNS.
_PAGE_TYPES_WELCOME_PATTERNS = tuple(
    (
        re.compile(
            r"(?:^|(?<=\n))"
            + re.escape(old).replace(re.escape("{example}"), r"(?P<example>\[\[[^\]\n]+\]\])")
            + r"(?=\n\n|\n?\Z)"
        ),
        new,
    )
    for old, new in _PAGE_TYPES_WELCOME_SECTIONS
)


async def _rewrite_page_types_welcome_sections(db: aiosqlite.Connection, has_index: bool) -> None:
    """Swap the seeded "page types" section, as a versioned edit (see m018)."""
    from app.services.search import rebuild_search_index

    rows = await db.execute_fetchall(
        "SELECT id, title, content_md, version, deleted_at FROM pages "
        "WHERE content_md LIKE '%Document / 🧠 Mindmap%'"
    )
    for row in rows:
        old_content = row["content_md"] or ""
        content = old_content
        for pattern, new in _PAGE_TYPES_WELCOME_PATTERNS:
            content = pattern.sub(
                lambda m, new=new: new.format(example=m["example"]), content, count=1
            )
        if content == old_content:
            continue
        await db.execute(
            """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
               SELECT ?, ?, ?, NULL, COALESCE(MAX(version_num), 0) + 1
               FROM page_versions WHERE page_id = ?""",
            (row["id"], row["title"], old_content, row["id"]),
        )
        await db.execute(
            "UPDATE pages SET content_md = ?, version = ?, updated_at = CURRENT_TIMESTAMP "
            "WHERE id = ?",
            (content, row["version"] + 1, row["id"]),
        )
        if has_index and row["deleted_at"] is None:
            await rebuild_search_index(db, row["id"], row["title"], content)


async def _m019_mindmap_pages_to_blocks(db: aiosqlite.Connection) -> None:
    """Turn every mindmap page into an article holding a ```mindmap block.

    Mindmaps now live inside articles, so the separate page type and its
    layout column go away. Each mindmap page, including its version history
    and pages in the trash, is rewritten in place (no new version: the
    history is converted too, so reverting keeps rendering a mindmap).
    Live pages are re-indexed for the same reason as in m018. The seeded
    welcome pages' section on picking the Mindmap page type is rewritten
    too, where it is still as seeded.
    """
    from app.services.search import rebuild_search_index

    has_index = bool(await db.execute_fetchall(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_index'"
    ))
    await _rewrite_page_types_welcome_sections(db, has_index)

    if await _column_exists(db, "pages", "page_type"):
        has_layout = await _column_exists(db, "pages", "mindmap_layout")
        layout_col = "mindmap_layout" if has_layout else "NULL AS mindmap_layout"
        pages = await db.execute_fetchall(
            f"SELECT id, title, content_md, {layout_col}, deleted_at FROM pages "
            "WHERE page_type = 'mindmap'"
        )
        for page in pages:
            content = _mindmap_page_to_block(page["content_md"], page["title"], page["mindmap_layout"])
            await db.execute("UPDATE pages SET content_md = ? WHERE id = ?", (content, page["id"]))
            versions = await db.execute_fetchall(
                "SELECT id, title, content_md FROM page_versions WHERE page_id = ?", (page["id"],)
            )
            for version in versions:
                await db.execute(
                    "UPDATE page_versions SET content_md = ? WHERE id = ?",
                    (
                        _mindmap_page_to_block(
                            version["content_md"], version["title"], page["mindmap_layout"]
                        ),
                        version["id"],
                    ),
                )
            if has_index and page["deleted_at"] is None:
                await rebuild_search_index(db, page["id"], page["title"], content)
        if pages:
            logger.info("Converted %d mindmap page(s) into articles", len(pages))

    await db.execute("DROP INDEX IF EXISTS idx_pages_type")
    for column in ("page_type", "mindmap_layout"):
        if await _column_exists(db, "pages", column):
            await db.execute(f"ALTER TABLE pages DROP COLUMN {column}")


async def _m020_page_deleted_with(db: aiosqlite.Connection) -> None:
    """Add `deleted_with_id`: the page whose deletion took this one to the trash.

    Deleting a page trashes its whole subtree; the descendants point at that
    page so the trash can list, restore and purge the tree as one item.
    Pages trashed before this keep NULL and stay separate items.
    """
    if not await _column_exists(db, "pages", "deleted_with_id"):
        await db.execute("ALTER TABLE pages ADD COLUMN deleted_with_id INTEGER")



async def _m021_user_email_digest(db: aiosqlite.Connection) -> None:
    """Add the per-user email digest preference and its progress markers.

    `digest_after_id` is the newest notification id already covered by a
    digest (or present when the user subscribed); `digest_sent_at` is when
    the last digest period was handled. Everyone starts unsubscribed.
    """
    columns = (
        ("digest_frequency", "TEXT NOT NULL DEFAULT 'off' "
         "CHECK (digest_frequency IN ('off', 'daily', 'weekly'))"),
        ("digest_language", "TEXT NOT NULL DEFAULT 'en'"),
        ("digest_after_id", "INTEGER NOT NULL DEFAULT 0"),
        ("digest_sent_at", "TIMESTAMP"),
    )
    for name, ddl in columns:
        if not await _column_exists(db, "users", name):
            await db.execute(f"ALTER TABLE users ADD COLUMN {name} {ddl}")


async def _m022_comment_threads(db: aiosqlite.Connection) -> None:
    """Threads for comments: replies, an optional quote anchor, resolving.

    A reply points at its thread's first comment (`parent_id`, one level).
    An inline comment stores the quoted text with a little context on each
    side so it can be found again after the page changes. Existing
    comments stay page-level, unresolved threads of their own.
    """
    columns = (
        ("parent_id", "INTEGER REFERENCES comments(id) ON DELETE CASCADE"),
        ("anchor_quote", "TEXT"),
        ("anchor_prefix", "TEXT"),
        ("anchor_suffix", "TEXT"),
        ("resolved_at", "TIMESTAMP"),
        ("resolved_by", "INTEGER REFERENCES users(id) ON DELETE SET NULL"),
    )
    for name, ddl in columns:
        if not await _column_exists(db, "comments", name):
            await db.execute(f"ALTER TABLE comments ADD COLUMN {name} {ddl}")

async def _m023_session_generation(db: aiosqlite.Connection) -> None:
    """Replace `users.sessions_revoked_at` with a `session_gen` counter.

    The timestamp had one-second resolution, so a session minted in the same
    second as the revocation survived it. Session JWTs now carry the
    generation they were minted under and a revocation bumps it. Users who
    had been revoked start at 1, so the tokens they held before (which carry
    no generation, read as 0) stay dead.
    """
    if not await _column_exists(db, "users", "session_gen"):
        await db.execute("ALTER TABLE users ADD COLUMN session_gen INTEGER NOT NULL DEFAULT 0")
    if await _column_exists(db, "users", "sessions_revoked_at"):
        await db.execute("UPDATE users SET session_gen = 1 WHERE sessions_revoked_at IS NOT NULL")
        await db.execute("ALTER TABLE users DROP COLUMN sessions_revoked_at")


async def _m024_sync_targets(db: aiosqlite.Connection) -> None:
    """同步目標，以及每個 diagram 跨站穩定的 sync_key。

    頁面用 ::drawio[整數 id] 引用 diagram，同一個 id 在別站是另一張圖，所以匯出時
    改寫成 sync_key。既有的 diagram 在這裡補上隨機值，新的在建立時產生。
    """
    await db.execute(
        """CREATE TABLE IF NOT EXISTS sync_targets (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            name           TEXT    NOT NULL,
            remote         TEXT    NOT NULL,
            branch         TEXT    NOT NULL DEFAULT 'main',
            token          TEXT,
            scope_kind     TEXT    NOT NULL CHECK (scope_kind IN ('subtree', 'public')),
            scope_slug     TEXT,
            interval_hours INTEGER NOT NULL DEFAULT 24,
            enabled        INTEGER NOT NULL DEFAULT 0,
            created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (remote, branch)
        )"""
    )
    # diagrams 表已經移除（m028），從更舊的版本升級時 SCHEMA_SQL 不會再建立它
    if await _table_exists(db, "diagrams"):
        if not await _column_exists(db, "diagrams", "sync_key"):
            await db.execute("ALTER TABLE diagrams ADD COLUMN sync_key TEXT")
        rows = await db.execute_fetchall("SELECT id FROM diagrams WHERE sync_key IS NULL")
        for row in rows:
            await db.execute(
                "UPDATE diagrams SET sync_key = ? WHERE id = ?", (uuid.uuid4().hex, row["id"])
            )


async def _m025_markdown_link_backlinks(db: aiosqlite.Connection) -> None:
    """重新解析每一頁的連結，把站內 Markdown 連結補進 backlinks。

    backlinks 以前只認 [[wikilink]]，[文字](/page/slug) 要等該頁下次存檔才會補上。
    已刪除的頁面還原時會重新解析，這裡不用處理。
    """
    from app.services.wikilink import parse_and_update_backlinks

    pages = await db.execute_fetchall("SELECT id, content_md FROM pages WHERE deleted_at IS NULL")
    for page in pages:
        await parse_and_update_backlinks(db, page["id"], page["content_md"])


async def _m026_api_token_root(db: aiosqlite.Connection) -> None:
    """Add `root_page_id` to api_tokens; existing tokens stay unrestricted (NULL)."""
    if not await _column_exists(db, "api_tokens", "root_page_id"):
        await db.execute("ALTER TABLE api_tokens ADD COLUMN root_page_id INTEGER")


async def _m027_guide_read_only(db: aiosqlite.Connection) -> None:
    """內建導覽改成唯讀（pages.is_guide），每次啟動都把導覽頁寫成這一版的導覽。

    以前導覽頁可以編輯，啟動時只更新沒人改過的頁，改過的頁從此停在舊版。這裡把
    還是導覽原樣的頁標成導覽頁；有人改過的頁轉成一般頁，內容留給團隊，導覽也不
    再補建它。guide_pages 紀錄改成只記 slug，判斷有沒有改過的 hash 之後用不到。
    1.0–1.3 的導覽沒有紀錄，各頁靠舊標題在導覽樹裡找（seed/guide/legacy-titles.json）。
    """
    if not await _column_exists(db, "pages", "is_guide"):
        await db.execute("ALTER TABLE pages ADD COLUMN is_guide INTEGER NOT NULL DEFAULT 0")
    homes = await _setting_json(db, "guide_home_slugs")
    if not isinstance(homes, dict):
        return
    record = await _setting_json(db, "guide_pages")
    if not isinstance(record, dict):
        record = {}
    for lang, root_slug in homes.items():
        pages = record.get(lang)
        if isinstance(pages, dict):
            pages = {name: e for name, e in pages.items() if isinstance(e, dict)}
        else:
            pages = await _find_legacy_guide(db, lang, root_slug)
            if pages is None:
                continue
        for entry in pages.values():
            rows = await db.execute_fetchall(
                "SELECT id, title, content_md, version FROM pages WHERE slug = ?", (entry.get("slug"),)
            )
            if rows and await _guide_page_unedited(db, rows[0], entry.get("hash")):
                await db.execute("UPDATE pages SET is_guide = 1 WHERE id = ?", (rows[0]["id"],))
        record[lang] = {name: {"slug": entry.get("slug")} for name, entry in pages.items()}
    await db.execute(
        "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('guide_pages', ?)",
        (json.dumps(record, ensure_ascii=False),),
    )


async def _setting_json(db: aiosqlite.Connection, key: str):
    rows = await db.execute_fetchall("SELECT value FROM site_settings WHERE key = ?", (key,))
    if not rows:
        return None
    try:
        return json.loads(rows[0]["value"])
    except ValueError:
        return None


async def _guide_page_unedited(db: aiosqlite.Connection, page, guide_hash: str | None) -> bool:
    if guide_hash:
        written = hashlib.sha256(f"{page['title']}\n{page['content_md']}".encode()).hexdigest()
        return written == guide_hash
    # 1.0–1.3 沒記 hash：只有導覽寫下的第一個版本，代表沒人改過
    rows = await db.execute_fetchall(
        "SELECT COUNT(*) AS n, MAX(version_num) AS v FROM page_versions WHERE page_id = ?",
        (page["id"],),
    )
    return page["version"] == 1 and rows[0]["n"] == 1 and rows[0]["v"] == 1


async def _find_legacy_guide(db: aiosqlite.Connection, lang: str, root_slug) -> dict | None:
    """{name: {"slug": slug}} of a 1.0–1.3 guide tree, found by the pages' old titles.

    None when the root page is gone. A page not found was renamed or deleted, so
    it is recorded with no slug and the guide does not add it back.
    """
    from app.guide import GUIDE_DIR

    roots = await db.execute_fetchall("SELECT id FROM pages WHERE slug = ?", (root_slug,))
    if not roots:
        return None
    titles = json.loads((GUIDE_DIR / "legacy-titles.json").read_text(encoding="utf-8")).get(lang, {})
    subtree = await db.execute_fetchall(
        """WITH RECURSIVE tree(id) AS (
               SELECT id FROM pages WHERE parent_id = ?
               UNION ALL
               SELECT p.id FROM pages p JOIN tree t ON p.parent_id = t.id
           )
           SELECT p.slug, p.title FROM pages p JOIN tree t ON p.id = t.id ORDER BY p.id""",
        (roots[0]["id"],),
    )
    found: dict[str, str] = {}
    for row in subtree:
        for name, title in titles.items():
            if name not in found and row["title"] == title:
                found[name] = row["slug"]
    pages = {"index": {"slug": root_slug}}
    for name in titles:
        pages[name] = {"slug": found.get(name)}
    return pages


# Milkdown 存檔時會把 ::drawio[123] 跳脫成 ::drawio\[123\]
_DRAWIO_EMBED_RE = re.compile(r"::drawio\\?\[(\d+)\\?\]")
_SVG_OPEN_TAG_RE = re.compile(r"<svg\b[^>]*>")
_SVG_NS = 'xmlns="http://www.w3.org/2000/svg"'


def _diagram_label(diagram) -> str:
    # 名稱要放進 ![alt](...)：換行與 [ ] 會讓圖片語法斷掉
    label = " ".join(diagram["name"].replace("[", "").replace("]", "").split())
    return label or f"diagram-{diagram['id']}"


def _standalone_svg(svg: str) -> str:
    """Add the SVG namespace if the snapshot lacks it.

    Diagrams used to be inlined into the page, where an SVG without a
    namespace still draws; loaded through <img> as a file it shows nothing.
    """
    tag = _SVG_OPEN_TAG_RE.search(svg)
    if tag is None or re.search(r"\sxmlns\s*=", tag.group(0)):
        return svg
    return svg[: tag.start() + 4] + f" {_SVG_NS}" + svg[tag.start() + 4 :]


def _placeholder_svg(label: str) -> str:
    text = html.escape(f"Draw.io diagram “{label}” had no preview")
    return (
        f'<svg {_SVG_NS} width="480" height="80" viewBox="0 0 480 80">'
        '<rect x="1" y="1" width="478" height="78" rx="8" fill="#f4f4f4" stroke="#999" stroke-dasharray="6 4"/>'
        f'<text x="240" y="45" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#555">{text}</text>'
        "</svg>"
    )


async def _m028_drawio_to_media(db: aiosqlite.Connection) -> None:
    """Turn every Draw.io diagram into an SVG media file and drop the diagrams table.

    Draw.io is gone from the app. Each `::drawio[id]` in pages (trashed ones
    too), their history, templates and drafts becomes a plain image of the
    diagram's SVG snapshot, rewritten in place without a new version, like
    m019. A diagram without a snapshot becomes a placeholder image saying
    so. Diagrams no page embeds are kept as unreferenced media so they stay
    in the media library. The draw.io XML is not kept. Embeds of a diagram
    that no longer exists are left as written.
    """
    if not await _table_exists(db, "diagrams"):
        return
    from app.config import settings
    from app.services.media_ref import parse_and_update_media_refs
    from app.services.search import rebuild_search_index

    diagrams = {
        r["id"]: r
        for r in await db.execute_fetchall(
            "SELECT id, name, svg_cache, created_by, created_at FROM diagrams"
        )
    }
    media_dir = Path(settings.MEDIA_DIR)
    images: dict[int, str] = {}

    async def save_as_media(diagram) -> str:
        label = _diagram_label(diagram)
        svg = _standalone_svg(diagram["svg_cache"]) if diagram["svg_cache"] else _placeholder_svg(label)
        data = svg.encode("utf-8")
        filename = f"{uuid.uuid4().hex}.svg"
        filepath = media_dir / filename
        filepath.write_bytes(data)
        await db.execute(
            """INSERT INTO media (filename, original_name, filepath, mime_type, size_bytes,
                                  uploaded_by, uploaded_at)
               VALUES (?, ?, ?, 'image/svg+xml', ?, ?, COALESCE(?, CURRENT_TIMESTAMP))""",
            (filename, f"{label}.svg", str(filepath), len(data), diagram["created_by"], diagram["created_at"]),
        )
        return f"![{label}](/api/media/{filename})"

    async def rewrite(content: str) -> str:
        for diagram_id in {int(i) for i in _DRAWIO_EMBED_RE.findall(content)} & diagrams.keys() - images.keys():
            images[diagram_id] = await save_as_media(diagrams[diagram_id])
        return _DRAWIO_EMBED_RE.sub(lambda m: images.get(int(m[1]), m[0]), content)

    has_index = await _table_exists(db, "search_index")
    pages = await db.execute_fetchall(
        "SELECT id, title, content_md, deleted_at FROM pages WHERE content_md LIKE '%::drawio%'"
    )
    for page in pages:
        content = await rewrite(page["content_md"])
        if content == page["content_md"]:
            continue
        await db.execute("UPDATE pages SET content_md = ? WHERE id = ?", (content, page["id"]))
        await parse_and_update_media_refs(db, page["id"], content)
        if has_index and page["deleted_at"] is None:
            await rebuild_search_index(db, page["id"], page["title"], content)

    for table, key in (("page_versions", "id"), ("templates", "id"), ("page_drafts", "rowid")):
        # 直接對舊資料庫跑 migration 時（沒先跑 SCHEMA_SQL）較新的表還不存在
        if not await _table_exists(db, table):
            continue
        rows = await db.execute_fetchall(
            f"SELECT {key} AS k, content_md FROM {table} WHERE content_md LIKE '%::drawio%'"
        )
        for row in rows:
            content = await rewrite(row["content_md"])
            if content != row["content_md"]:
                await db.execute(f"UPDATE {table} SET content_md = ? WHERE {key} = ?", (content, row["k"]))

    unused = [d for i, d in diagrams.items() if i not in images and d["svg_cache"]]
    for diagram in unused:
        await save_as_media(diagram)

    await db.execute("DROP TABLE diagrams")
    if diagrams:
        logger.info(
            "Converted %d Draw.io diagram(s) into SVG media (%d not embedded anywhere)",
            len(images) + len(unused), len(unused),
        )


# 1.3 以前的預設範本名稱和說明是英文；只改還是原預設值的，使用者改過的保留
_TEMPLATE_RENAMES = (
    (("Troubleshooting", "問題排除指南模板"), ("問題排除", "問題排除指南模板")),
    (("ADR", "Architecture Decision Record"), ("ADR", "架構決策紀錄")),
)


async def _m029_template_names(db: aiosqlite.Connection) -> None:
    for (old_name, old_description), (new_name, new_description) in _TEMPLATE_RENAMES:
        if old_name != new_name and await db.execute_fetchall(
            "SELECT 1 FROM templates WHERE name = ?", (new_name,)
        ):
            continue
        await db.execute(
            "UPDATE templates SET name = ?, description = ? WHERE name = ? AND description = ?",
            (new_name, new_description, old_name, old_description),
        )
    await db.commit()


MIGRATIONS: list[Migration] = [
    (1, "user_profile_columns", _m001_user_profile_columns),
    (2, "user_soft_delete", _m002_user_soft_delete),
    (3, "page_version_counter", _m003_page_version_counter),
    (4, "page_soft_delete", _m004_page_soft_delete),
    (5, "page_is_public", _m005_page_is_public),
    (6, "auth_identities", _m006_auth_identities),
    (7, "groups_ldap_dn", _m007_groups_ldap_dn),
    (8, "api_tokens_extend", _m008_api_tokens_extend),
    (9, "page_type", _m009_page_type),
    (10, "site_settings", _m010_site_settings),
    (11, "mindmap_layout", _m011_mindmap_layout),
    (12, "user_bio", _m012_user_bio),
    (13, "user_is_active", _m013_user_is_active),
    (14, "hex_page_slugs", _m014_hex_page_slugs),
    (15, "user_session_security", _m015_user_session_security),
    (16, "acl_manage_permission", _m016_acl_manage_permission),
    (17, "api_token_scope", _m017_api_token_scope),
    (18, "welcome_ai_chat_to_mcp", _m018_welcome_ai_chat_to_mcp),
    (19, "mindmap_pages_to_blocks", _m019_mindmap_pages_to_blocks),
    (20, "page_deleted_with", _m020_page_deleted_with),
    (21, "user_email_digest", _m021_user_email_digest),
    (22, "comment_threads", _m022_comment_threads),
    (23, "session_generation", _m023_session_generation),
    (24, "sync_targets", _m024_sync_targets),
    (25, "markdown_link_backlinks", _m025_markdown_link_backlinks),
    (26, "api_token_root", _m026_api_token_root),
    (27, "guide_read_only", _m027_guide_read_only),
    (28, "drawio_to_media", _m028_drawio_to_media),
    (29, "template_names", _m029_template_names),
]


# ── Post-migration index invariants ────────────────────────────────────────
# These indexes reference columns added by migrations, so they can't live in
# SCHEMA_SQL (which runs first and would hit "no such column" on an upgrade).
# They can't live in the migration bodies either: when a fresh DB boots,
# every migration is detected as pre-applied and skipped, so an index baked
# into a migration body would never run. Treating them as always-ensure
# invariants after migrations is idempotent and covers both paths.
_INDEX_INVARIANTS = (
    "CREATE INDEX IF NOT EXISTS idx_users_deleted ON users(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_pages_deleted ON pages(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_pages_public ON pages(slug) WHERE is_public = 1",
    "CREATE INDEX IF NOT EXISTS idx_pages_deleted_with ON pages(deleted_with_id) "
    "WHERE deleted_with_id IS NOT NULL",
    # Deleting a thread cascades to its replies through parent_id.
    "CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id) "
    "WHERE parent_id IS NOT NULL",
    # SQLite can't express "column-level UNIQUE only when non-NULL" in a
    # plain CREATE TABLE; the partial unique index is the standard workaround
    # and matches what groups.ldap_dn needs.
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_ldap_dn "
    "ON groups(ldap_dn) WHERE ldap_dn IS NOT NULL",
    # ON DELETE CASCADE on auth_identities.user_id would be a full scan
    # without this. Declared in SCHEMA_SQL but that's skipped on upgrades
    # where the backfill marks m006 as already applied.
    "CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id)",
)


async def _ensure_indexes(db: aiosqlite.Connection) -> None:
    for stmt in _INDEX_INVARIANTS:
        await db.execute(stmt)
    await db.commit()


# ── Runner ─────────────────────────────────────────────────────────────────


async def _ensure_ledger(db: aiosqlite.Connection) -> None:
    await db.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version    INTEGER PRIMARY KEY,
            name       TEXT    NOT NULL,
            applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    await db.commit()


async def _applied_versions(db: aiosqlite.Connection) -> set[int]:
    rows = await db.execute_fetchall("SELECT version FROM schema_migrations")
    return {r["version"] for r in rows}


async def _detect_preexisting(db: aiosqlite.Connection) -> set[int]:
    """Infer which shipped migrations are already effectively applied.

    Needed for databases created before this module existed: the schema may
    already carry columns added by earlier in-place ALTERs. Backfilling the
    ledger here keeps the upgrade silent — no re-running of idempotent DDL,
    no spurious log lines about "applying migration v3".

    Only probes for artifacts the migration actually creates; anything more
    ambitious (row counts, index options) gets fragile fast.
    """
    applied: set[int] = set()
    if await _column_exists(db, "users", "display_name") and await _column_exists(
        db, "users", "email"
    ):
        applied.add(1)
    if await _column_exists(db, "users", "deleted_at") and await _column_exists(
        db, "users", "original_username"
    ):
        applied.add(2)
    if await _column_exists(db, "pages", "version"):
        applied.add(3)
    if await _column_exists(db, "pages", "deleted_at"):
        applied.add(4)
    if await _column_exists(db, "pages", "is_public"):
        applied.add(5)
    rows = await db.execute_fetchall(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='auth_identities'"
    )
    if rows:
        applied.add(6)
    if await _column_exists(db, "groups", "ldap_dn"):
        applied.add(7)
    if await _column_exists(db, "api_tokens", "prefix"):
        applied.add(8)
    if await _column_exists(db, "pages", "page_type"):
        applied.add(9)
    rows = await db.execute_fetchall(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='site_settings'"
    )
    if rows:
        applied.add(10)
    if await _column_exists(db, "pages", "mindmap_layout"):
        applied.add(11)
    if await _column_exists(db, "users", "bio"):
        applied.add(12)
    return applied


async def _table_exists(db: aiosqlite.Connection, table: str) -> bool:
    rows = await db.execute_fetchall(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
    )
    return bool(rows)


async def pending_migrations(db: aiosqlite.Connection) -> list[int]:
    """Versions `run_migrations` would apply to an existing database, read
    without writing anything. A database with no pages table is a new install:
    init_db creates the current schema, so there is nothing to upgrade."""
    if not await _table_exists(db, "pages"):
        return []
    applied: set[int] = set()
    if await _table_exists(db, "schema_migrations"):
        applied = await _applied_versions(db)
    if not applied:
        applied = await _detect_preexisting(db)
    return [version for version, _, _ in MIGRATIONS if version not in applied]


async def run_migrations(db: aiosqlite.Connection) -> list[int]:
    """Apply any pending migrations. Returns the versions applied this run.

    Also ensures schema-invariant indexes (see `_INDEX_INVARIANTS`) regardless
    of whether any migration ran, so fresh DBs get them too.
    """
    await _ensure_ledger(db)

    applied = await _applied_versions(db)
    # First run against a pre-existing DB: backfill the ledger from what's
    # observable in the schema, so we don't re-announce "applying v1…v5".
    if not applied:
        inferred = await _detect_preexisting(db)
        for v in sorted(inferred):
            name = next((n for (ver, n, _) in MIGRATIONS if ver == v), f"legacy_{v}")
            await db.execute(
                "INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (?, ?)",
                (v, name),
            )
        if inferred:
            await db.commit()
        applied = inferred

    just_applied: list[int] = []
    for version, name, fn in MIGRATIONS:
        if version in applied:
            continue
        logger.info("Applying schema migration %03d: %s", version, name)
        try:
            await fn(db)
            await db.execute(
                "INSERT INTO schema_migrations (version, name) VALUES (?, ?)",
                (version, name),
            )
            await db.commit()
        except Exception:
            # Leave the half-applied state on disk so an operator can inspect
            # it. The next startup will retry from this same migration.
            logger.exception("Schema migration %03d (%s) failed", version, name)
            raise
        just_applied.append(version)

    await _ensure_indexes(db)
    return just_applied
