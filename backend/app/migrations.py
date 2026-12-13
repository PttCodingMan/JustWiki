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
  * 舊的 migration 只能從清單前端整批移除，同時把 OLDEST_UPGRADABLE 調到最後
    移除的版本，讓更舊的資料庫在啟動時被拒絕，而不是只升級一半。
  * Each migration must be idempotent at the SQL level (IF NOT EXISTS, column
    probes, etc.) so partial re-runs are safe if a crash happens mid-run.
  * Use `run_migrations` as the single entry point. It returns the list of
    versions applied in this invocation; callers can use that signal to
    decide whether expensive follow-up work (full-text rebuild etc.) is
    needed.
"""
import html
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Awaitable, Callable

import aiosqlite

logger = logging.getLogger(__name__)

MigrationFn = Callable[[aiosqlite.Connection], Awaitable[None]]
Migration = tuple[int, str, MigrationFn]


class DatabaseTooOld(RuntimeError):
    """The database predates the oldest version this release can upgrade."""


async def _column_exists(db: aiosqlite.Connection, table: str, col: str) -> bool:
    # PRAGMA doesn't accept bind params for the table name, so quote the
    # identifier defensively. Today every caller passes a hard-coded literal,
    # but quoting blocks injection if a future caller ever feeds user input.
    safe = table.replace('"', '""')
    rows = await db.execute_fetchall(f'PRAGMA table_info("{safe}")')
    return any(r["name"] == col for r in rows)


# ── Migration functions ────────────────────────────────────────────────────
# New migrations go at the bottom. Never renumber or edit a shipped migration.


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

# A section only counts as untouched when it stands alone: it starts a line
# and is followed by a blank line or the end of the page. That way a section
# someone extended (say, an extra bullet or mindmap node) is left alone.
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
    """Swap the seeded "page types" section where it still reads as seeded.

    Each rewritten page gets a normal versioned edit (the old content is
    snapshotted into page_versions and `pages.version` bumps) so the change
    shows up in its history and can be reverted.
    """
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
    Live pages are re-indexed here because init_db only rebuilds the search
    index when it is empty; search_index is created after migrations run,
    so a database without it has nothing to update. The seeded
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
    """已由 030 取代：內建導覽不再唯讀，也不再隨程式更新，這裡什麼都不做。

    保留編號是因為已升級的資料庫在 schema_migrations 記著它。
    """


async def _setting_json(db: aiosqlite.Connection, key: str):
    rows = await db.execute_fetchall("SELECT value FROM site_settings WHERE key = ?", (key,))
    if not rows:
        return None
    try:
        return json.loads(rows[0]["value"])
    except ValueError:
        return None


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


async def _m030_welcome_pages(db: aiosqlite.Connection) -> None:
    """內建導覽不再隨每個 wiki 種下：導覽頁變成一般頁面，使用說明只留在 demo。

    各語言導覽的根頁面（原 guide_home_slugs）成為該語言的歡迎信（welcome_page_slugs），
    頁面本身的內容、版本、留言、標籤和位置都不動。導覽專用的紀錄與 pages.is_guide 欄位移除。
    """
    homes = await _setting_json(db, "guide_home_slugs")
    if isinstance(homes, dict):
        await db.execute(
            "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('welcome_page_slugs', ?)",
            (json.dumps(homes, ensure_ascii=False),),
        )
    await db.execute("DELETE FROM site_settings WHERE key IN ('guide_home_slugs', 'guide_pages')")
    if await _column_exists(db, "pages", "is_guide"):
        await db.execute("ALTER TABLE pages DROP COLUMN is_guide")


MIGRATIONS: list[Migration] = [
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
    (30, "welcome_pages", _m030_welcome_pages),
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
    # without this. Declared in SCHEMA_SQL, but databases upgraded from before
    # the migration ledger had m006 marked as applied and never got it.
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


# 1.0 之前的 migration（v1–v18）已經移除，資料庫至少要跑過 v18（0.1.11）才能從這裡接著升級
OLDEST_UPGRADABLE = 18


async def _require_upgradable(db: aiosqlite.Connection, applied: set[int]) -> None:
    """資料庫比 0.1.11 還舊時丟出 DatabaseTooOld，不讓它只跑一半的升級。

    ledger 是空的有兩種情況：新資料庫的 schema 已經是最新的；ledger 出現之前
    （0.0.x）的資料庫則缺少 v17 加的 api_tokens.scope 欄位。
    """
    if applied:
        too_old = max(applied) < OLDEST_UPGRADABLE
    else:
        too_old = not await _column_exists(db, "api_tokens", "scope")
    if too_old:
        raise DatabaseTooOld(
            "This database was written by a JustWiki version older than 0.1.11, which "
            "this version can no longer upgrade. Nothing was changed. Start it once with "
            "JustWiki 1.4.0 to bring it up to date, then start this version."
        )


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
    await _require_upgradable(db, applied)
    return [version for version, _, _ in MIGRATIONS if version not in applied]


async def run_migrations(db: aiosqlite.Connection) -> list[int]:
    """Apply any pending migrations. Returns the versions applied this run.

    Also ensures schema-invariant indexes (see `_INDEX_INVARIANTS`) regardless
    of whether any migration ran, so fresh DBs get them too.
    """
    await _ensure_ledger(db)

    applied = await _applied_versions(db)
    await _require_upgradable(db, applied)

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
