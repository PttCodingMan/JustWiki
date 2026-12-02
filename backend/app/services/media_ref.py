import re

# Match /api/media/{filename} inside markdown image tags, plain URLs, or HTML attrs.
# Filename is whatever isn't a quote, paren, whitespace, or closing bracket.
MEDIA_URL_RE = re.compile(r'/api/media/([^\s"\'()<>\]]+)')


def extract_media_filenames(content_md: str) -> set[str]:
    """Extract all referenced media filenames from markdown content."""
    return {m.group(1) for m in MEDIA_URL_RE.finditer(content_md or "")}


async def media_ids_named_in(db, content_md: str) -> list[int]:
    """Ids of existing media files whose URL appears in `content_md`."""
    filenames = extract_media_filenames(content_md)
    if not filenames:
        return []
    placeholders = ",".join("?" for _ in filenames)
    rows = await db.execute_fetchall(
        f"SELECT id FROM media WHERE filename IN ({placeholders})",
        list(filenames),
    )
    return [r["id"] for r in rows]


async def parse_and_update_media_refs(db, page_id: int, content_md: str, author: dict | None = None):
    """Parse media URLs from content and update the media_references table.

    A reference makes the file readable by everyone who can read the page,
    so `author` may only add references to media they can read themselves;
    references the page already had are kept. `author=None` is for trusted
    callers (admin import, the one-time backfill).
    """
    from app.services.acl import can_read_media

    named = await media_ids_named_in(db, content_md)
    existing = {
        r["media_id"] for r in await db.execute_fetchall(
            "SELECT media_id FROM media_references WHERE page_id = ?", (page_id,)
        )
    }
    allowed = [
        media_id for media_id in named
        if author is None or media_id in existing or await can_read_media(db, author, media_id)
    ]

    await db.execute("DELETE FROM media_references WHERE page_id = ?", (page_id,))
    for media_id in allowed:
        await db.execute(
            "INSERT OR IGNORE INTO media_references (page_id, media_id) VALUES (?, ?)",
            (page_id, media_id),
        )
