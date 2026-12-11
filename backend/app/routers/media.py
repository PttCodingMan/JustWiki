from pathlib import Path
from fastapi import APIRouter, UploadFile, File, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from app.schemas import MediaResponse, MediaListItem
from app.auth import get_current_user, require_admin, get_optional_user
from app.config import settings
from app.database import fetch_one_or_404, get_db, write_transaction
from app.services.acl import list_readable_page_ids
from app.services.media_files import readable_media, stored_media_path, store_upload

router = APIRouter(prefix="/api/media", tags=["media"])

# 略高於管理員「上傳大小上限」設定允許的最大值（100 MB，見
# services/site_settings.py），實際上限由 upload_media 依設定判斷。
MAX_UPLOAD_BODY = 105 * 1024 * 1024

# Extensions the browser may render inline, each mapped to the explicit
# Content-Type we serve it as. Anything NOT in this set is served as a
# download with a neutral type so it can never execute as active content
# (HTML/SVG/script) in the app's origin.
_INLINE_SAFE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
}

@router.post("/upload", response_model=MediaResponse, status_code=201, max_body_size=MAX_UPLOAD_BODY)
async def upload_media(
    file: UploadFile = File(...),
    user=Depends(get_current_user),
):
    content = await file.read()
    return await store_upload(await get_db(), user, file.filename, content, file.content_type)


@router.get("", response_model=list[MediaListItem])
async def list_media(user=Depends(get_current_user)):
    """List uploaded media visible to the current user.

    Admins see everything. Other users see media that is either (a)
    uploaded by them (handles orphan media) or (b) referenced by at least
    one live page they can read. Only admins can delete entries.
    """
    db = await get_db()
    rows = await db.execute_fetchall(
        """SELECT m.id, m.filename, m.original_name, m.mime_type, m.size_bytes,
                  m.uploaded_by, m.uploaded_at,
                  CASE WHEN u.display_name IS NOT NULL AND u.display_name != ''
                       THEN u.display_name ELSE u.username END AS uploaded_by_name,
                  (SELECT COUNT(*) FROM media_references r
                                    JOIN pages p ON p.id = r.page_id
                                    WHERE r.media_id = m.id AND p.deleted_at IS NULL) AS reference_count
           FROM media m
           LEFT JOIN users u ON u.id = m.uploaded_by
           ORDER BY m.uploaded_at DESC"""
    )

    # Single grouped query for referenced pages across all media, keyed by media_id.
    ref_rows = await db.execute_fetchall(
        """SELECT mr.media_id, p.id, p.slug, p.title
           FROM media_references mr
           JOIN pages p ON p.id = mr.page_id
           WHERE p.deleted_at IS NULL
           ORDER BY p.title"""
    )
    refs_by_media: dict[int, list[dict]] = {}
    refs_page_ids_by_media: dict[int, set[int]] = {}
    for r in ref_rows:
        refs_by_media.setdefault(r["media_id"], []).append(
            {"id": r["id"], "slug": r["slug"], "title": r["title"]}
        )
        refs_page_ids_by_media.setdefault(r["media_id"], set()).add(r["id"])

    is_admin = user.get("role") == "admin"
    readable_ids: set[int] = set()
    if not is_admin:
        readable_ids = await list_readable_page_ids(db, user)

    items: list[dict] = []
    for r in rows:
        item = dict(r)
        media_id = item["id"]
        referenced = refs_by_media.get(media_id, [])
        if not is_admin:
            ref_ids = refs_page_ids_by_media.get(media_id, set())
            if ref_ids:
                # Referenced media: must intersect with readable pages.
                if not (ref_ids & readable_ids):
                    continue
                # Hide referenced-page entries the user can't read.
                referenced = [p for p in referenced if p["id"] in readable_ids]
            else:
                # Orphan: only uploader sees it.
                if item["uploaded_by"] != user["id"]:
                    continue
        item["referenced_pages"] = referenced
        item["url"] = f"/api/media/{item['filename']}"
        items.append(item)
    return items


@router.delete("/{media_id}", status_code=204)
async def delete_media(media_id: int, user=Depends(require_admin)):
    """Delete an uploaded media file. Refuses if any live page still references it."""
    db = await get_db()
    row = await fetch_one_or_404(
        db, "SELECT filename, filepath FROM media WHERE id = ?", (media_id,), "Media not found"
    )

    ref_rows = await db.execute_fetchall(
        """SELECT COUNT(*) AS cnt
           FROM media_references mr
           JOIN pages p ON p.id = mr.page_id
           WHERE mr.media_id = ? AND p.deleted_at IS NULL""",
        (media_id,),
    )
    if ref_rows[0]["cnt"] > 0:
        raise HTTPException(
            status_code=409,
            detail="Media is referenced by one or more pages and cannot be deleted",
        )

    # Remove the file on disk. Guard against path traversal and missing files.
    media_dir = Path(settings.MEDIA_DIR).resolve()
    filepath = (media_dir / row["filename"]).resolve()
    if filepath.is_relative_to(media_dir) and filepath.exists():
        try:
            filepath.unlink()
        except OSError:
            pass  # Row deletion still proceeds; orphan file can be cleaned later.

    async with write_transaction(db):
        await db.execute("DELETE FROM media WHERE id = ?", (media_id,))


# logo.png ships with the install and is referenced from the login page and
# the default welcome content, so it must be fetchable without auth.
_ALWAYS_PUBLIC_FILENAMES = {"logo.png"}


def _safe_media_response(filepath: Path) -> FileResponse:
    """FileResponse hardened against the browser rendering active content.

    Only a fixed allow-list of image/pdf extensions is served inline, each
    with an explicit trusted Content-Type so the browser never sniffs or
    guesses from the (attacker-influenced) extension. Everything else —
    SVG, text, or any unexpected extension — is served as a neutral
    ``application/octet-stream`` attachment, so a stored file can never run
    as HTML/SVG/script in the app's origin even if it slipped past the
    upload-time content checks.
    """
    headers = {"X-Content-Type-Options": "nosniff"}
    ext = filepath.suffix.lower()
    inline_type = _INLINE_SAFE_TYPES.get(ext)
    if inline_type is not None:
        return FileResponse(filepath, media_type=inline_type, headers=headers)
    if ext == ".svg":
        # SVG can carry script, but it only executes as a *top-level* document
        # (direct navigation, <iframe>, <object>) — never when painted through
        # <img>. Force an attachment disposition so navigating straight to the
        # URL downloads instead of rendering, while still serving the explicit
        # image/svg+xml type so legitimate `![icon](/api/media/x.svg)` embeds
        # keep rendering in <img>.
        headers["Content-Disposition"] = f'attachment; filename="{filepath.name}"'
        return FileResponse(filepath, media_type="image/svg+xml", headers=headers)
    # Everything else (text, svgz, or an unexpected extension): neutral
    # download so it can never run as active content in the app's origin.
    headers["Content-Disposition"] = f'attachment; filename="{filepath.name}"'
    return FileResponse(filepath, media_type="application/octet-stream", headers=headers)


async def _media_is_public(db, filename: str) -> bool:
    """True if at least one live, public page references this media file."""
    rows = await db.execute_fetchall(
        """SELECT 1
           FROM media m
           JOIN media_references mr ON mr.media_id = m.id
           JOIN pages p ON p.id = mr.page_id
           WHERE m.filename = ?
             AND p.is_public = 1
             AND p.deleted_at IS NULL
           LIMIT 1""",
        (filename,),
    )
    return bool(rows)


@router.get("/{filename}")
async def get_media(filename: str, request: Request):
    filepath = stored_media_path(filename)

    # Bundled-with-install files (e.g. logo.png) are always fetchable.
    if filename in _ALWAYS_PUBLIC_FILENAMES:
        return _safe_media_response(filepath)

    db = await get_db()
    user = await get_optional_user(request)

    if user is None:
        # When ANONYMOUS_READ is on, fall through to the synthetic guest so
        # media on open-default pages renders for visitors. Without this,
        # demo-mode pages with images look broken — every <img src> 404s
        # because get_optional_user returns None even when /api/pages/{slug}
        # would have served the page to the same visitor as a guest viewer.
        from app.config import settings as app_settings
        from app.auth import anonymous_user
        if app_settings.ANONYMOUS_READ:
            user = anonymous_user()
        else:
            # Flag off → fall back to the legacy is_public path so existing
            # share-a-public-page deployments keep working. This is the
            # asymmetric piece: /api/pages/{slug} returns 401 for the same
            # unauthenticated request, but a public page is served by
            # routers/public.py which embeds <img src="/api/media/...">,
            # and those tags must resolve without a session. Keep the two
            # paths aligned on what counts as "public": only media that
            # lives on a page with is_public=1.
            if not await _media_is_public(db, filename):
                raise HTTPException(status_code=404, detail="File not found")
            return _safe_media_response(filepath)

    # Authenticated: admin short-circuits, otherwise run the ACL check.
    if user.get("role") == "admin":
        return _safe_media_response(filepath)

    await readable_media(db, user, filename)
    return _safe_media_response(filepath)
