"""MCP tools that upload and read media files."""
import base64
import binascii
from pathlib import PurePath

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import (
    BlobResourceContents,
    CallToolResult,
    EmbeddedResource,
    ImageContent,
    TextContent,
    ToolAnnotations,
)

from app.mcp_core import READ_ONLY, mcp, require_write_scope, tool_scope
from app.mcp_models import UploadedMedia
from app.services import media_files

# A tool's arguments are written out by the model token by token, so base64
# much past this is more than an agent can produce in one call anyway.
MAX_UPLOAD_MEDIA_BYTES = 1024 * 1024
# Read results go into the model's context.
MAX_READ_MEDIA_BYTES = 5 * 1024 * 1024

_UPLOAD_MIME_BY_EXT = {ext: mime for mime, ext in media_files.MIME_EXT.items()} | {
    ".jpeg": "image/jpeg",
    ".markdown": "text/markdown",
}
_IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
_TEXT_TYPES = {"image/svg+xml", "text/plain", "text/markdown"}


def _markdown_for(original_name: str, mime: str, url: str) -> str:
    label = original_name.replace("[", "(").replace("]", ")")
    if mime in _IMAGE_TYPES or mime == "image/svg+xml":
        return f"![{label}]({url})"
    return f"[{label}]({url})"


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def upload_media(filename: str, content_base64: str, ctx: Context) -> UploadedMedia:
    """Store a file (PNG, JPEG, GIF, WebP, SVG, PDF, .txt or .md, up to 1 MB)
    and return its URL and the Markdown to put in a page. The type comes from
    `filename`'s extension and must match the content. A file nothing links
    to is visible only to you."""
    ext = PurePath(filename).suffix.lower()
    mime = _UPLOAD_MIME_BY_EXT.get(ext)
    if mime is None:
        allowed = ", ".join(sorted(_UPLOAD_MIME_BY_EXT))
        raise ToolError(f"Unsupported file type {ext or '(no extension)'}; use one of {allowed}")
    try:
        content = base64.b64decode(content_base64, validate=True)
    except binascii.Error as exc:
        raise ToolError("content_base64 is not valid base64") from exc
    if len(content) > MAX_UPLOAD_MEDIA_BYTES:
        raise ToolError(
            "File too large for MCP: the limit is 1 MB. Upload larger files in the web UI or through the REST API"
        )
    async with tool_scope(ctx) as (db, user):
        require_write_scope(user)
        stored = await media_files.store_upload(db, user, filename, content, mime)
    return UploadedMedia(
        filename=stored["filename"],
        url=stored["url"],
        markdown=_markdown_for(filename, mime, stored["url"]),
    )


@mcp.tool(annotations=READ_ONLY)
async def read_media(filename: str, ctx: Context) -> CallToolResult:
    """Read a media file by its stored name, the last part of its
    /api/media/<filename> URL. Images come back as images, SVG and text files
    as text, PDFs as an embedded file."""
    async with tool_scope(ctx) as (db, user):
        path = media_files.stored_media_path(filename)
        row = await media_files.readable_media(db, user, filename)
    size = path.stat().st_size
    if size > MAX_READ_MEDIA_BYTES:
        raise ToolError(f"{filename} is too large to read through MCP ({size} bytes, limit 5 MB)")
    data = path.read_bytes()
    mime = row["mime_type"]
    summary = TextContent(
        type="text", text=f"{row['original_name'] or filename} ({mime}, {size} bytes)"
    )
    if mime in _IMAGE_TYPES:
        body = ImageContent(type="image", data=base64.b64encode(data).decode(), mime_type=mime)
    elif mime in _TEXT_TYPES:
        body = TextContent(type="text", text=data.decode("utf-8", errors="replace"))
    else:
        body = EmbeddedResource(
            type="resource",
            resource=BlobResourceContents(
                uri=f"justwiki://media/{filename}",
                mime_type=mime,
                blob=base64.b64encode(data).decode(),
            ),
        )
    return CallToolResult(content=[summary, body])
