"""Stored media files: upload validation and storage, and the read check,
shared by the media router and MCP tools.

Raises HTTPException for permission and validation errors so the REST routes
can pass them straight through.
"""
import re
import uuid
from pathlib import Path

from fastapi import HTTPException

from app.config import settings
from app.database import write_transaction
from app.services import site_settings
from app.services.acl import can_read_media

# Canonical on-disk extension per allowed MIME. The stored filename's
# extension is derived from the *validated* content type — never from the
# uploader-supplied filename — so a `text/plain` upload named "x.html" can't
# be stored as `<uuid>.html` and later served as text/html (stored XSS).
MIME_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
    "application/pdf": ".pdf",
    "text/plain": ".txt",
    "text/markdown": ".md",
}
ALLOWED_TYPES = frozenset(MIME_EXT)

# SVG can carry embedded scripts. We keep SVG uploads in the allow-list for
# diagrams/icons but refuse anything that contains executable markup — and we
# still force `Content-Disposition: attachment` + `X-Content-Type-Options:
# nosniff` when serving SVG, so a crafted file can never run as HTML in the
# app's origin even if it slips through this filter.
#   - <script>, <foreignObject>, <iframe>: direct script injection
#   - <use>: can pull external SVG via xlink:href / href
#   - <animate>, <set>: can mutate href to javascript: at runtime
#   - on*= attributes: inline event handlers
#   - javascript: URI in any attribute (covers <a href="javascript:...">)
_SVG_SCRIPT_RE = re.compile(
    rb"<\s*(?:script|use|animate|set|foreignObject|iframe)[\s>/]"
    rb"|on[a-z]+\s*=|javascript:",
    re.IGNORECASE,
)


def _sniff_mime(content: bytes) -> str | None:
    """Return a best-effort MIME type inferred from the first bytes.

    We don't pull in `python-magic` (libmagic C dep) — a short header table
    covers the types in ALLOWED_TYPES. Returns None when we can't tell, in
    which case the caller falls back to trust the client header only for
    plain-text formats. The goal is to catch obvious content-type lies
    (PNG header declared as `image/jpeg`; shell script declared as
    `image/png`), not to be exhaustive.
    """
    if not content:
        return None
    head = content[:32]
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"GIF87a") or head.startswith(b"GIF89a"):
        return "image/gif"
    if head[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith(b"%PDF-"):
        return "application/pdf"
    # SVG: skip a BOM/whitespace and check for '<svg' or an XML prolog that
    # contains '<svg'.
    lead = content[:512].lstrip().lower()
    if lead.startswith(b"<?xml"):
        lead = lead.split(b"?>", 1)[-1].lstrip()
    if lead.startswith(b"<svg"):
        return "image/svg+xml"
    # text/plain and text/markdown have no reliable magic; leave as None.
    return None


def check_media_content(content: bytes, content_type: str) -> str | None:
    """Validate an upload's bytes against its declared type.

    Returns an error message, or None when the content is acceptable. Shared
    by the upload route and the importer so both apply the same rules.
    """
    # Client-declared Content-Type is untrusted — verify against magic bytes
    # for formats we can recognise. Mismatches almost always indicate a
    # polyglot / mislabelled upload trying to dodge the allow-list.
    sniffed = _sniff_mime(content)
    if sniffed is not None and sniffed != content_type:
        return f"File contents do not match declared type {content_type}"

    # SVG is an XML format that can carry <script> / event handlers. We still
    # store it (diagrams use SVG), but refuse anything that contains
    # executable markup. The serve path additionally forces an attachment
    # disposition + nosniff so the browser never parses it as active content.
    if content_type == "image/svg+xml" and _SVG_SCRIPT_RE.search(content):
        return "SVG upload contains scripting or event handlers"
    return None


async def store_upload(db, user: dict, original_name: str, content: bytes, content_type: str) -> dict:
    """Validate ``content`` as ``content_type`` and store it as a new media
    file uploaded by ``user``."""
    if user.get("role") == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot upload media")
    if content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {content_type}")

    # Admin-configurable (Admin → Site settings); this route's body cap
    # (MAX_UPLOAD_BODY) sits above the setting's max, so this check is the
    # one that decides.
    max_mb = await site_settings.get_int("max_upload_mb")
    size = len(content)
    if size > max_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"File too large. Maximum size is {max_mb} MB")

    error = check_media_content(content, content_type)
    if error:
        raise HTTPException(status_code=400, detail=error)

    # Derive the stored extension from the validated content type, not the
    # uploader's filename — the filename extension is attacker-controlled and
    # drives the served Content-Type. content_type is guaranteed to be in
    # ALLOWED_TYPES (checked above), which is exactly MIME_EXT's keyset.
    ext = MIME_EXT.get(content_type, "")
    filename = f"{uuid.uuid4().hex}{ext}"
    filepath = Path(settings.MEDIA_DIR) / filename

    filepath.write_bytes(content)

    async with write_transaction(db):
        cursor = await db.execute(
            """INSERT INTO media (filename, original_name, filepath, mime_type, size_bytes, uploaded_by)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (filename, original_name, str(filepath), content_type, size, user["id"]),
        )

    return {
        "id": cursor.lastrowid,
        "filename": filename,
        "original_name": original_name or "",
        "filepath": str(filepath),
        "mime_type": content_type or "",
        "size_bytes": size,
        "uploaded_by": user["id"],
        "url": f"/api/media/{filename}",
    }


def stored_media_path(filename: str) -> Path:
    """The file for ``filename`` inside MEDIA_DIR; 400 for a path outside it,
    404 if there is no such file."""
    media_dir = Path(settings.MEDIA_DIR).resolve()
    filepath = (media_dir / filename).resolve()

    # Prevent path traversal: resolved path must be inside MEDIA_DIR
    if not filepath.is_relative_to(media_dir):
        raise HTTPException(status_code=400, detail="Invalid filename")

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return filepath


async def readable_media(db, user: dict, filename: str) -> dict:
    """The ``media`` row for ``filename`` if ``user`` may read it; 404
    otherwise, the same as for a missing file."""
    rows = await db.execute_fetchall(
        "SELECT id, filename, original_name, mime_type, size_bytes FROM media WHERE filename = ?",
        (filename,),
    )
    # File exists on disk but not in DB — treat as not found for safety.
    if not rows or not await can_read_media(db, user, rows[0]["id"]):
        raise HTTPException(status_code=404, detail="File not found")
    return dict(rows[0])
