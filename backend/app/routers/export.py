import asyncio
import base64
import html as _html
import io
import mimetypes
import re
import urllib.parse
import zipfile
from pathlib import Path

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse, HTMLResponse
from markdown_it import MarkdownIt
from markdown_it.renderer import RendererHTML
from mdit_py_plugins.container import container_plugin
from mdit_py_plugins.footnote import footnote_plugin
from mdit_py_plugins.tasklists import tasklists_plugin

from app.auth import require_admin
from app.config import settings
from app.database import get_db
from app.services.acl import PageAccess, can_read_media, page_dep
from app.services.image_layout import image_layout_rule, wrap_image_html
from app.services.markdown_text import wikilink_rule
from app.services.media_ref import media_ids_named_in


# Matches `src="/api/media/<name>"` (optionally with a scheme+host prefix or
# query/fragment). Only attribute-form srcs — URLs in user text aren't rewritten.
_MEDIA_SRC_PATTERN = re.compile(
    r'(?P<prefix>src=")'
    r'(?:https?://[^/"]+)?'
    r'/api/media/'
    r'(?P<filename>[^"?#]+)'
    r'(?:[?#][^"]*)?"'
)


def _inline_media_srcs(html: str, allowed: set[str] | None = None) -> str:
    """Rewrite ``/api/media/<file>`` image srcs into ``data:`` URIs.

    Without this, downloaded HTML opened via ``file://`` and print-dialog
    PDFs saved from the browser can't resolve the media URLs, so embedded
    images silently disappear from the export. Inlining keeps the artifact
    self-contained. Only filenames in ``allowed`` are inlined (``None``:
    all, for the admin-only site export); naming a file in a page must not
    hand its bytes to someone who may not read it.
    """
    media_dir = Path(settings.MEDIA_DIR).resolve()

    def _replace(match: re.Match) -> str:
        filename = match.group("filename")
        if allowed is not None and filename not in allowed:
            return match.group(0)
        try:
            filepath = (media_dir / filename).resolve()
            if not filepath.is_relative_to(media_dir) or not filepath.is_file():
                return match.group(0)
            data = filepath.read_bytes()
        except OSError:
            return match.group(0)
        mime = mimetypes.guess_type(str(filepath))[0] or "application/octet-stream"
        b64 = base64.b64encode(data).decode("ascii")
        return f'{match.group("prefix")}data:{mime};base64,{b64}"'

    return _MEDIA_SRC_PATTERN.sub(_replace, html)

async def _readable_media_filenames(user: dict, content_md: str) -> set[str]:
    db = await get_db()
    readable = [m for m in await media_ids_named_in(db, content_md) if await can_read_media(db, user, m)]
    if not readable:
        return set()
    rows = await db.execute_fetchall(
        f"SELECT filename FROM media WHERE id IN ({','.join('?' * len(readable))})", readable
    )
    return {r["filename"] for r in rows}


router = APIRouter(prefix="/api/export", tags=["export"])

HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang TC', 'Noto Sans CJK TC', sans-serif; max-width: 820px; margin: 2rem auto; padding: 0 1.25rem; color: #1e293b; line-height: 1.7; background: #ffffff; }}
  h1, h2, h3, h4, h5, h6 {{ margin: 1.4em 0 0.6em; font-weight: 600; line-height: 1.3; }}
  h1 {{ font-size: 2em; border-bottom: 2px solid #e2e8f0; padding-bottom: 0.3em; }}
  h2 {{ font-size: 1.5em; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.3em; }}
  h3 {{ font-size: 1.25em; }}
  p {{ margin: 0.5em 0; }}
  ul, ol {{ padding-left: 1.6em; margin: 0.5em 0; }}
  li {{ margin: 0.25em 0; }}
  li.task-list-item {{ list-style: none; }}
  pre {{ background: #1e293b; color: #e2e8f0; padding: 1em; border-radius: 8px; overflow-x: auto; font-size: 0.9em; }}
  code {{ background: #f1f5f9; padding: 0.15em 0.4em; border-radius: 3px; font-size: 0.9em; font-family: 'SF Mono', Menlo, Consolas, monospace; }}
  pre code {{ background: none; padding: 0; color: inherit; font-size: 1em; }}
  blockquote {{ border-left: 4px solid #e2e8f0; padding-left: 1em; color: #64748b; margin: 0.75em 0; }}
  table {{ border-collapse: collapse; width: 100%; margin: 0.75em 0; }}
  th, td {{ border: 1px solid #e2e8f0; padding: 0.5em 0.75em; text-align: left; }}
  th {{ background: #f8fafc; font-weight: 600; }}
  img {{ max-width: 100%; border-radius: 6px; display: block; margin: 0.5em 0; }}
  a {{ color: #2563eb; text-decoration: underline; }}
  a.wikilink {{ color: #2563eb; text-decoration: none; border-bottom: 1px dashed #93c5fd; }}
  hr {{ border: none; border-top: 2px solid #e2e8f0; margin: 1.5em 0; }}
  .footnote-ref {{ font-size: 0.75em; }}
  .footnote-ref a {{ text-decoration: none; }}
  .footnotes {{ font-size: 0.9em; color: #475569; }}
  .footnote-backref {{ text-decoration: none; }}
  .callout {{ border: 1px solid; border-left-width: 4px; border-radius: 6px; padding: 0.75em 1em; margin: 1em 0; }}
  .callout-info {{ border-color: #bfdbfe; background: #f0f7ff; }}
  .callout-warning {{ border-color: #fde68a; background: #fffdf5; }}
  .callout-tip {{ border-color: #a7f3d0; background: #f0fdf8; }}
  .callout-danger {{ border-color: #fecaca; background: #fff5f5; }}
  .sticky-note {{ box-sizing: border-box; width: min(15em, 42%); padding: 1.2em 1em 1em; background: #fbeea0; color: #3b3526; box-shadow: 0 8px 14px -10px rgba(0,0,0,.4); rotate: var(--sticky-tilt, 0deg); }}
  .sticky-note p {{ margin: 0; }}
  .sticky-note p + p {{ margin-top: 0.5em; }}
  .sticky-note--right {{ float: right; margin: 0.35em 0.25em 1em 1.75em; }}
  .sticky-note--left {{ float: left; margin: 0.35em 1.75em 1em 0.25em; }}
  .sticky-note--tilt-0 {{ --sticky-tilt: 2.5deg; }}
  .sticky-note--tilt-1 {{ --sticky-tilt: -2deg; }}
  .sticky-note--tilt-2 {{ --sticky-tilt: -3deg; }}
  .sticky-note--tilt-3 {{ --sticky-tilt: 1.5deg; }}
  .meta {{ color: #94a3b8; font-size: 0.85em; margin-bottom: 2em; }}
  .jw-img {{ --jw-img-push: max(0px, var(--jw-img-dx, 0px) - 1.5em); display: block; box-sizing: border-box; width: var(--jw-img-width, fit-content); max-width: 100%; margin: calc(0.75em + var(--jw-img-dy, 0px)) 0 calc(0.75em + var(--jw-img-dy, 0px)) var(--jw-img-push); rotate: var(--jw-img-tilt, 0deg); scale: var(--jw-img-scale, 1); }}
  .jw-img-box {{ display: block; position: relative; }}
  .jw-img img {{ display: block; width: 100%; margin: 0; }}
  .jw-img--center {{ margin-inline: auto; }}
  .jw-img--wrap-left {{ float: left; width: var(--jw-img-width, 50%); margin: calc(0.35em + var(--jw-img-dy, 0px)) calc(1.75em + var(--jw-img-dx, 0px)) calc(1em + var(--jw-img-dy, 0px)) var(--jw-img-push); }}
  .jw-img--wrap-right {{ float: right; width: var(--jw-img-width, 50%); margin: calc(0.35em + var(--jw-img-dy, 0px)) var(--jw-img-push) calc(1em + var(--jw-img-dy, 0px)) calc(1.75em + var(--jw-img-dx, 0px)); }}
  .jw-img--wrap-left, .jw-img--wrap-right {{ shape-outside: var(--jw-img-shape) border-box; shape-margin: 1.5em; }}
  .jw-img--r180 img {{ transform: rotate(180deg); }}
  .jw-img--r90:not(.is-fitted) img {{ transform: rotate(90deg); }}
  .jw-img--r270:not(.is-fitted) img {{ transform: rotate(-90deg); }}
  .jw-img.is-fitted {{ width: var(--jw-img-width, var(--jw-img-h)); }}
  .jw-img.is-fitted .jw-img-box {{ aspect-ratio: 1 / var(--jw-img-ratio); overflow: hidden; }}
  .jw-img.is-fitted img {{ position: absolute; left: 50%; top: 50%; width: calc(var(--jw-img-ratio) * 100%); max-width: none; transform: translate(-50%, -50%) rotate(90deg); }}
  .jw-img--r270.is-fitted img {{ transform: translate(-50%, -50%) rotate(-90deg); }}
  h1, h2, h3, h4, h5, h6, hr, pre, table, .callout {{ clear: both; }}
  @media (max-width: 640px) {{
    .jw-img {{ rotate: none; scale: none; margin: 0.75em 0; shape-outside: none; }}
    .jw-img--center {{ margin-inline: auto; }}
    .jw-img--wrap-left, .jw-img--wrap-right {{ float: none; width: 100%; }}
    .sticky-note--left, .sticky-note--right {{ float: none; width: auto; max-width: 20em; margin: 1em auto; }}
  }}
</style>
</head>
<body>
<h1>{title}</h1>
<div class="meta">Exported from JustWiki &middot; /{slug}</div>
{content}
<script>
// 轉 90°／270° 與傾斜的外框都要量過尺寸才排得對，CSS 拿不到；算法同 frontend/src/lib/imageLayout.js
function jwFitTurn(img) {{
  var box = img.closest('.jw-img--r90, .jw-img--r270');
  if (!box || !img.naturalWidth) return;
  box.style.setProperty('--jw-img-ratio', String(img.naturalWidth / img.naturalHeight));
  box.style.setProperty('--jw-img-h', img.naturalHeight + 'px');
  box.classList.add('is-fitted');
}}
function jwFitTilt(box) {{
  var deg = parseFloat(box.style.getPropertyValue('--jw-img-tilt'));
  var w = box.offsetWidth, h = box.offsetHeight;
  if (!deg || !w || !h) return;
  var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  var bw = w * Math.abs(c) + h * Math.abs(s), bh = w * Math.abs(s) + h * Math.abs(c);
  var k = Math.min(1, box.parentElement.clientWidth / bw);
  var pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(function (p) {{
    return (w / 2 + k * (p[0] * c - p[1] * s)).toFixed(1) + 'px ' + (h / 2 + k * (p[0] * s + p[1] * c)).toFixed(1) + 'px';
  }});
  box.style.setProperty('--jw-img-dx', ((bw * k - w) / 2).toFixed(1) + 'px');
  box.style.setProperty('--jw-img-dy', ((bh * k - h) / 2).toFixed(1) + 'px');
  box.style.setProperty('--jw-img-scale', k.toFixed(3));
  box.style.setProperty('--jw-img-shape', 'polygon(' + pts.join(', ') + ')');
}}
function jwFitAll() {{ document.querySelectorAll('.jw-img').forEach(jwFitTilt); }}
document.querySelectorAll('.jw-img img').forEach(function (img) {{
  function fit() {{ jwFitTurn(img); jwFitTilt(img.closest('.jw-img')); }}
  if (img.complete) fit(); else img.addEventListener('load', fit);
}});
window.addEventListener('resize', jwFitAll);
</script>
</body>
</html>"""

SITE_INDEX_TEMPLATE = """<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>JustWiki Export</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; color: #1e293b; }}
  h1 {{ border-bottom: 2px solid #e2e8f0; padding-bottom: 0.3em; }}
  a {{ color: #2563eb; text-decoration: none; }}
  a:hover {{ text-decoration: underline; }}
  li {{ margin: 0.3em 0; }}
</style>
</head>
<body>
<h1>JustWiki</h1>
<ul>
{page_list}
</ul>
</body>
</html>"""


def _render_wikilink(self, tokens, idx, options, env) -> str:
    meta = tokens[idx].meta
    # Same href form as the site index, so links resolve inside the zip.
    href = _html.escape(urllib.parse.quote(meta["slug"], safe=""))
    return f'<a href="{href}.html" class="wikilink">{_html.escape(meta["display"])}</a>'


def _render_callout(self, tokens, idx, options, env) -> str:
    if tokens[idx].nesting == 1:
        # Only the validated first word — `info` holds the rest of the
        # `:::` line verbatim, which is user text.
        kind = tokens[idx].info.split(maxsplit=1)[0]
        return f'<div class="callout callout-{kind}">\n'
    return "</div>\n"


_STICKY_SIDES = ("left", "right")
_STICKY_TILTS = 4


def _render_sticky(self, tokens, idx, options, env) -> str:
    # Same markup as the viewer's sticky notes (frontend/src/lib/markdown.js).
    if tokens[idx].nesting != 1:
        return "</div>\n"
    words = tokens[idx].info.split()
    side = words[1] if len(words) > 1 and words[1] in _STICKY_SIDES else "right"
    n = sum(1 for t in tokens[:idx] if t.type == "container_sticky_open")
    return f'<div class="sticky-note sticky-note--{side} sticky-note--tilt-{n % _STICKY_TILTS}" role="note">\n'


def _render_image(self, tokens, idx, options, env) -> str:
    img = RendererHTML.image(self, tokens, idx, options, env)
    return wrap_image_html(img, tokens[idx].meta.get("layout"))


def _build_markdown() -> MarkdownIt:
    # Same base as the web viewer (lib/markdown.js): CommonMark + GFM tables,
    # strikethrough, task lists, linkify, raw HTML off. markdown-it's link
    # validation already drops javascript:/vbscript:/data: URLs.
    md = (
        MarkdownIt("commonmark", {"html": False, "linkify": True})
        .enable(["table", "strikethrough", "linkify"])
        .use(tasklists_plugin)
        # Footnotes as in the viewer: `[^label]` only, no inline `^[note]`;
        # the export has no margin, so the notes stay at the end of the page.
        .use(footnote_plugin, inline=False)
    )
    for kind in ("info", "warning", "tip", "danger"):
        md.use(container_plugin, name=kind, render=_render_callout)
    md.use(container_plugin, name="sticky", render=_render_sticky)
    md.inline.ruler.before("link", "wikilink", wikilink_rule)
    md.add_render_rule("wikilink", _render_wikilink)
    md.core.ruler.after("text_join", "image_layout", image_layout_rule)
    md.add_render_rule("image", _render_image)
    return md


_md = _build_markdown()


def md_to_simple_html(text):
    """Render page markdown to HTML for export (no JS deps)."""
    return _md.render(text or "")


@router.get("/page/{slug}")
async def export_page(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    page = ctx.page
    allowed = await _readable_media_filenames(ctx.user, page["content_md"])
    # Render + inline media in a thread: _inline_media_srcs reads files
    # synchronously and md_to_simple_html does CPU work. Pages with many
    # embedded images would otherwise stall the event loop.
    html_content = await asyncio.to_thread(
        lambda: _inline_media_srcs(md_to_simple_html(page["content_md"]), allowed)
    )
    # Escape title/slug: they're rendered into <title>, <h1>, and a meta
    # breadcrumb as raw text, so a page title containing e.g. `<script>` would
    # execute when the exported HTML is opened locally (file:// context).
    full_html = HTML_TEMPLATE.format(
        title=_html.escape(page["title"]),
        slug=_html.escape(page["slug"]),
        content=html_content,
    )

    return HTMLResponse(content=full_html, headers={
        "Content-Disposition": f'attachment; filename="{slug}.html"',
    })


def build_site_files(pages):
    """Render pages into ``[(filename, html), ...]`` for a static export.

    Shared by the HTTP zip endpoint and the CLI demo-site builder so both
    paths produce byte-identical output.
    """
    files = []
    page_links = []
    for p in pages:
        page = dict(p)
        html_content = _inline_media_srcs(md_to_simple_html(page["content_md"]))
        safe_title = _html.escape(page["title"])
        safe_slug = _html.escape(page["slug"])
        full_html = HTML_TEMPLATE.format(
            title=safe_title,
            slug=safe_slug,
            content=html_content,
        )
        files.append((f"{page['slug']}.html", full_html))
        # Both href and link text need escaping — slug may contain chars
        # that break the attribute, title may contain HTML.
        page_links.append(
            f'<li><a href="{urllib.parse.quote(page["slug"], safe="")}.html">'
            f'{safe_title}</a></li>'
        )

    index_html = SITE_INDEX_TEMPLATE.format(page_list="\n".join(page_links))
    files.append(("index.html", index_html))
    return files


@router.get("/site")
async def export_site(
    format: str = Query("html"),
    user=Depends(require_admin),
):
    """Export all pages as a static HTML site in a .zip file.

    Admin-only because partial exports (containing only the caller's
    readable pages) would be confusing and silently omit content.
    """
    db = await get_db()
    pages = await db.execute_fetchall(
        "SELECT id, slug, title, content_md FROM pages WHERE deleted_at IS NULL ORDER BY title"
    )

    # File reads (_inline_media_srcs), HTML rendering, and zip compression
    # are all blocking; do the whole bundle off the event loop.
    def _build_zip() -> io.BytesIO:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
            for filename, content in build_site_files(pages):
                zf.writestr(filename, content)
        out.seek(0)
        return out

    buf = await asyncio.to_thread(_build_zip)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=just-wiki-site.zip"},
    )
