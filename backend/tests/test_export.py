import base64
from pathlib import Path

import pytest

from app.config import settings
from app.database import get_db

@pytest.mark.asyncio
async def test_export_page(auth_client):
    # Create page
    created = await auth_client.post("/api/pages", json={
        "title": "Export Page",
        "content_md": "Export content",
    })
    slug = created.json()["slug"]

    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "text/html; charset=utf-8"
    assert b"Export content" in response.content

@pytest.mark.asyncio
async def test_export_page_is_plain_download(auth_client):
    """Page export is a plain HTML attachment — printing is handled client-side
    via the browser's own print dialog on the live page view, so the export
    must not ship auto-print scripts or hint banners."""
    created = await auth_client.post("/api/pages", json={
        "title": "Html Only",
        "content_md": "Plain html export",
    })
    slug = created.json()["slug"]

    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    assert "window.print()" not in response.text
    assert "print-hint" not in response.text


@pytest.mark.asyncio
async def test_export_page_inlines_media_images(auth_client):
    """Images served from /api/media must be embedded as data URIs so the
    exported file stays self-contained when opened via file:// or saved as PDF.
    """
    # 1x1 PNG, placed directly in MEDIA_DIR to bypass the auth-gated upload
    # endpoint (which would require bouncing through a multipart request).
    png_bytes = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    filename = "export-test-pixel.png"
    filepath = Path(settings.MEDIA_DIR) / filename
    filepath.write_bytes(png_bytes)
    # A media row of the caller's own: export only inlines media they can read.
    me = (await auth_client.get("/api/auth/me")).json()
    db = await get_db()
    await db.execute(
        "INSERT INTO media (filename, original_name, filepath, mime_type, size_bytes, uploaded_by) "
        "VALUES (?, ?, ?, 'image/png', ?, ?)",
        (filename, filename, str(filepath), len(png_bytes), me["id"]),
    )
    await db.commit()

    try:
        created = await auth_client.post("/api/pages", json={
            "title": "With Image",
            "content_md": f"Has image: ![pixel](/api/media/{filename})",
        })
        slug = created.json()["slug"]

        response = await auth_client.get(f"/api/export/page/{slug}")
        assert response.status_code == 200
        body = response.text
        expected = "data:image/png;base64," + base64.b64encode(png_bytes).decode()
        assert expected in body
        # Raw /api/media path must not leak through in the exported src.
        assert f'src="/api/media/{filename}"' not in body
    finally:
        filepath.unlink(missing_ok=True)
        await db.execute("DELETE FROM media WHERE filename = ?", (filename,))
        await db.commit()


@pytest.mark.asyncio
async def test_export_double_backtick_doesnt_desync_inline_code(auth_client):
    """`` `x` `` (double-backtick escape for a backtick inside inline code) must
    not flip <code>/</code> tags for later inline code in the same document.

    Regression: the original `([^`]+)` regex paired backticks left-to-right,
    so ``| `` `x` `` | `y` |`` left stray backticks that inverted every
    subsequent `<code>` span — e.g. `.env` rendered as `</code>.env`.
    """
    created = await auth_client.post("/api/pages", json={
        "title": "Backtick Escape",
        "content_md": (
            "Escape demo: `` `inner` ``\n\n"
            "Later inline: `./data` and `.env`\n"
        ),
    })
    slug = created.json()["slug"]
    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    body = response.text

    # The later inline codes must render with correctly ordered tags.
    assert "<code>./data</code>" in body
    assert "<code>.env</code>" in body
    # And no flipped tags should leak out.
    assert "</code>./data" not in body
    assert "</code>.env" not in body


@pytest.mark.asyncio
async def test_export_escapes_title_and_slug(auth_client):
    """Title/slug are injected raw into <title>, <h1>, <a href>, meta — any
    HTML in them must be escaped so opening the downloaded HTML doesn't run
    attacker-controlled script.
    """
    created = await auth_client.post("/api/pages", json={
        "title": "<script>alert('xss-title')</script>",
        "content_md": "body",
    })
    slug = created.json()["slug"]
    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    body = response.text
    # Escaped form should appear; raw <script> tag for the title should not.
    assert "&lt;script&gt;alert(&#x27;xss-title&#x27;)&lt;/script&gt;" in body
    assert "<script>alert('xss-title')</script>" not in body


@pytest.mark.asyncio
async def test_export_site_escapes_title_in_index(admin_client):
    """Site export's index.html lists page titles as link text — must escape
    both the title (link text) and slug (href)."""
    await admin_client.post("/api/pages", json={
        "title": "<img src=x onerror=alert(1)>",
        "content_md": "body",
    })
    import zipfile, io
    response = await admin_client.get("/api/export/site")
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.content)) as zf:
        index = zf.read("index.html").decode()
    assert "&lt;img src=x onerror=alert(1)&gt;" in index
    assert "<img src=x onerror=alert(1)>" not in index


@pytest.mark.asyncio
async def test_export_site_requires_admin(auth_client):
    # Non-admins should be blocked — site exports would otherwise silently
    # omit ACL-restricted content with no user-visible indicator.
    response = await auth_client.get("/api/export/site")
    assert response.status_code == 403


@pytest.mark.asyncio
async def test_export_site_admin(admin_client):
    response = await admin_client.get("/api/export/site")
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "application/zip"


@pytest.mark.asyncio
async def test_export_renders_wiki_extensions(auth_client):
    """Wikilinks point at the sibling `<slug>.html` files of a site export,
    and callouts become styled blocks rather than literal `:::` text."""
    created = await auth_client.post("/api/pages", json={
        "title": "Extensions",
        "content_md": (
            "See [[other-page|the other page]] and [[中文頁]].\n\n"
            ":::warning\nCareful **now**\n:::\n"
        ),
    })
    slug = created.json()["slug"]
    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    body = response.text
    assert '<a href="other-page.html" class="wikilink">the other page</a>' in body
    assert '<a href="%E4%B8%AD%E6%96%87%E9%A0%81.html" class="wikilink">中文頁</a>' in body
    assert '<div class="callout callout-warning">' in body
    assert "<strong>now</strong>" in body
    assert ":::" not in body


@pytest.mark.asyncio
async def test_export_renders_sticky_notes(auth_client):
    """Sticky notes keep the viewer's markup: the side asked for (right by
    default) and a different lean for each note on the page."""
    created = await auth_client.post("/api/pages", json={
        "title": "Notes",
        "content_md": ":::sticky\nRun the tests\n:::\n\nText\n\n:::sticky left\nHi\n:::\n\n:::sticky \"><b>x\nOdd\n:::\n",
    })
    slug = created.json()["slug"]
    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    body = response.text
    assert '<div class="sticky-note sticky-note--right sticky-note--tilt-0" role="note">' in body
    assert '<div class="sticky-note sticky-note--left sticky-note--tilt-1" role="note">' in body
    assert '<div class="sticky-note sticky-note--right sticky-note--tilt-2" role="note">' in body
    assert "<b>x" not in body
    assert ":::" not in body


@pytest.mark.asyncio
async def test_export_does_not_emit_raw_html_or_script_urls(auth_client):
    created = await auth_client.post("/api/pages", json={
        "title": "Hostile",
        "content_md": (
            "<script>alert(1)</script>\n\n"
            "[click](javascript:alert(2))\n\n"
            ':::info "><img src=x onerror=alert(3)>\nbody\n:::\n'
        ),
    })
    slug = created.json()["slug"]
    response = await auth_client.get(f"/api/export/page/{slug}")
    assert response.status_code == 200
    body = response.text
    assert "<script>alert(1)</script>" not in body
    assert 'href="javascript:' not in body
    assert "<img src=x" not in body
    assert '<div class="callout callout-info">' in body
