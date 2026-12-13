import html
import logging
import re
import uuid
from pathlib import Path

import aiosqlite

from app.migrations.schema import table_exists

logger = logging.getLogger(__name__)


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


async def migrate(db: aiosqlite.Connection) -> None:
    """Turn every Draw.io diagram into an SVG media file and drop the diagrams table.

    Draw.io is gone from the app. Each `::drawio[id]` in pages (trashed ones
    too), their history, templates and drafts becomes a plain image of the
    diagram's SVG snapshot, rewritten in place without a new version, like
    m019. A diagram without a snapshot becomes a placeholder image saying
    so. Diagrams no page embeds are kept as unreferenced media so they stay
    in the media library. The draw.io XML is not kept. Embeds of a diagram
    that no longer exists are left as written.
    """
    if not await table_exists(db, "diagrams"):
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

    has_index = await table_exists(db, "search_index")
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
        if not await table_exists(db, table):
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
