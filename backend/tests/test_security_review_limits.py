"""Regression tests for the 1.0 security review: work and size limits."""
import io
import time
import uuid
import zipfile

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token
from app.main import app
from app.services import md_import
from app.services.markdown_text import markdown_to_plain
from app.services.md_import import ImportFailed, ImportSource
from app.services import search


def _zip(members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in members.items():
            zf.writestr(name, data)
    return buf.getvalue()


async def _user(db, role="editor") -> dict:
    name = f"lim-{uuid.uuid4().hex[:8]}"
    cur = await db.execute("INSERT INTO users (username, password_hash, role) VALUES (?, 'x', ?)", (name, role))
    await db.commit()
    return {"id": cur.lastrowid, "username": name, "role": role}


def _client(user) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test",
                       headers={"Authorization": f"Bearer {create_token(user['id'], user['username'], user['role'])}"})


# ── Import archives ────────────────────────────────────────────────────────


def test_oversized_members_count_toward_the_decompression_budget(monkeypatch):
    monkeypatch.setattr(md_import, "MAX_TOTAL_UNCOMPRESSED", 1024 * 1024)
    limit = 64 * 1024
    src = ImportSource.from_upload("x.zip", _zip({f"big{i}.md": b"a" * (limit + 1) for i in range(40)}))
    with pytest.raises(ImportFailed):
        for path in src.paths:
            src.read(path, limit)


def test_too_many_entries_is_rejected_before_the_archive_is_parsed(monkeypatch):
    monkeypatch.setattr(md_import, "MAX_ENTRIES", 10)
    data = _zip({f"p{i}.md": b"# p" for i in range(50)})

    def must_not_parse(*args, **kwargs):
        raise AssertionError("central directory parsed before the entry limit was checked")

    monkeypatch.setattr(md_import.zipfile, "ZipFile", must_not_parse)
    with pytest.raises(ImportFailed):
        ImportSource.from_upload("x.zip", data)


def test_archives_within_the_entry_limit_still_import(monkeypatch):
    monkeypatch.setattr(md_import, "MAX_ENTRIES", 10)
    src = ImportSource.from_upload("x.zip", _zip({f"p{i}.md": b"# p" for i in range(10)}))
    assert len(src.paths) == 10


# ── Search ─────────────────────────────────────────────────────────────────


def test_search_uses_a_bounded_number_of_terms():
    question = " ".join(f"t{i}" for i in range(500))
    assert len(search.build_like_words(question)) <= getattr(search, "MAX_SEARCH_TERMS", 0)


async def test_overlong_search_query_is_rejected(db):
    viewer = await _user(db, "viewer")
    async with _client(viewer) as c:
        r = await c.get("/api/search", params={"q": "ab " * 1000})
    assert r.status_code == 422


# ── Version diff ───────────────────────────────────────────────────────────


async def test_diff_of_huge_versions_is_refused(db, monkeypatch):
    from app.services import page_queries
    monkeypatch.setattr(page_queries, "MAX_DIFF_LINES", 100)
    editor = await _user(db)
    async with _client(editor) as c:
        page = (await c.post("/api/pages", json={"title": "big diff", "content_md": "x"})).json()
        lines = [f"l{i}\n" for i in range(200)]
        swapped = [lines[i ^ 1] for i in range(200)]
        r = await c.put(f"/api/pages/{page['slug']}", json={"content_md": "".join(lines), "base_version": page["version"]})
        r = await c.put(f"/api/pages/{page['slug']}", json={"content_md": "".join(swapped), "base_version": r.json()["version"]})
        r = await c.get(f"/api/pages/{page['slug']}/diff", params={"v1": 1, "v2": 2})
    assert r.status_code == 413


# ── Markdown parsing ───────────────────────────────────────────────────────


def _seconds(fn, n):
    started = time.perf_counter()
    fn("[[" * n + " tail")
    return time.perf_counter() - started


def test_unclosed_wikilinks_parse_in_linear_time():
    # 4 倍輸入：線性約 4 倍時間，平方級約 16 倍；用比例不受機器快慢影響
    assert _seconds(markdown_to_plain, 40_000) / _seconds(markdown_to_plain, 10_000) < 8


# ── Profile fields copied into other users' responses ─────────────────────


async def test_display_name_and_email_have_a_length_limit(db):
    viewer = await _user(db, "viewer")
    async with _client(viewer) as c:
        r = await c.put("/api/auth/profile", json={"display_name": "x" * 10_000})
        assert r.status_code == 422
        r = await c.put("/api/auth/profile", json={"email": "a" * 10_000 + "@example.test"})
        assert r.status_code in (400, 422)


def test_unclosed_wikilinks_extract_backlinks_in_linear_time():
    from app.services.wikilink import extract_wikilink_slugs
    assert extract_wikilink_slugs("[[" * 25_000 + " tail") == set()
    assert _seconds(extract_wikilink_slugs, 40_000) / _seconds(extract_wikilink_slugs, 10_000) < 8
    assert extract_wikilink_slugs("see [[abc123|Title]] and ![[xyz]]") == {"abc123", "xyz"}
