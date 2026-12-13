import logging
import re

import aiosqlite

from app.migrations.schema import column_exists

logger = logging.getLogger(__name__)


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


async def migrate(db: aiosqlite.Connection) -> None:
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

    if await column_exists(db, "pages", "page_type"):
        has_layout = await column_exists(db, "pages", "mindmap_layout")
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
        if await column_exists(db, "pages", column):
            await db.execute(f"ALTER TABLE pages DROP COLUMN {column}")
