"""database.py: pool edge cases, scope guards, first-launch seeding and the
startup rebuild helpers.

Seeding tests run against a brand-new SQLite file with its own
ConnectionPool swapped in for the module-global one, so they see a truly
empty wiki without disturbing the shared session test DB.
"""
import asyncio
import json
import os
import sqlite3
import stat
from contextlib import asynccontextmanager

import pytest

from app import database
from app.auth import anonymous_user
from app.services.acl import can_read_media
from app.welcome import WELCOME_LANGUAGES, WELCOME_MEDIA_DIR, read_welcome_page
from app.config import settings
from app.database import (
    ConnectionPool,
    boot_db_context,
    get_db,
    init_db,
    rebuild_all_backlinks,
    rebuild_all_media_refs,
    rebuild_all_search_indexes,
    request_db_context,
    seed_welcome_page,
    write_transaction,
)


@asynccontextmanager
async def fresh_db(path, monkeypatch):
    """Bind a brand-new, initialised DB at `path` for the block."""
    pool = ConnectionPool(str(path))
    monkeypatch.setattr(database, "_pool", pool)
    try:
        async with boot_db_context() as conn:
            await init_db()
            yield conn
    finally:
        await pool.close()


@pytest.fixture
def media_dir(tmp_path, monkeypatch):
    d = tmp_path / "media"
    monkeypatch.setattr(settings, "MEDIA_DIR", str(d))
    return d


# ── First-launch seeding ─────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_seed_creates_one_letter_per_language(tmp_path, monkeypatch, media_dir):
    async with fresh_db(tmp_path / "fresh.db", monkeypatch) as db:
        await seed_welcome_page(db)

        pages = [dict(r) for r in await db.execute_fetchall(
            "SELECT id, slug, title, parent_id, sort_order FROM pages ORDER BY sort_order"
        )]
        assert [p["title"] for p in pages] == [read_welcome_page(lang)[0] for lang in WELCOME_LANGUAGES]
        assert all(p["parent_id"] is None for p in pages)

        # The letter in each language is that language's home.
        welcome = await db.execute_fetchall(
            "SELECT value FROM site_settings WHERE key = 'welcome_page_slugs'"
        )
        slugs = json.loads(welcome[0]["value"])
        assert list(slugs) == list(WELCOME_LANGUAGES)
        assert list(slugs.values()) == [p["slug"] for p in pages]
        # ...instead of pinning one page as everyone's home.
        assert await db.execute_fetchall(
            "SELECT 1 FROM site_settings WHERE key = 'home_page_slug'"
        ) == []

        # Every seeded page has a v1 history row and a search-index entry.
        versions = await db.execute_fetchall(
            "SELECT page_id FROM page_versions WHERE version_num = 1"
        )
        assert {v["page_id"] for v in versions} == {p["id"] for p in pages}
        indexed = await db.execute_fetchall("SELECT page_id FROM search_index")
        assert {int(r["page_id"]) for r in indexed} == {p["id"] for p in pages}

        # The logo is copied into the media dir and made world-readable.
        logo = media_dir / "logo.png"
        assert logo.exists() and logo.stat().st_size > 0
        assert stat.S_IMODE(logo.stat().st_mode) == 0o644

        # Second boot is a no-op: no duplicate pages.
        await seed_welcome_page(db)
        again = await db.execute_fetchall("SELECT COUNT(*) AS c FROM pages")
        assert again[0]["c"] == len(pages)


@pytest.mark.asyncio
async def test_seed_puts_the_letter_photos_in_the_media_library_for_every_reader(
    tmp_path, monkeypatch, media_dir
):
    photos = [p.name for p in WELCOME_MEDIA_DIR.glob("*.jpg")]
    assert photos
    async with fresh_db(tmp_path / "photos.db", monkeypatch) as db:
        await seed_welcome_page(db)
        for filename in photos:
            assert (media_dir / filename).read_bytes() == (WELCOME_MEDIA_DIR / filename).read_bytes()
            rows = await db.execute_fetchall(
                "SELECT id, mime_type FROM media WHERE filename = ?", (filename,)
            )
            assert len(rows) == 1, filename
            assert rows[0]["mime_type"] == "image/jpeg"
            assert await can_read_media(db, anonymous_user(), rows[0]["id"]), filename


@pytest.mark.asyncio
async def test_seed_keeps_existing_home_override_and_survives_logo_failure(
    tmp_path, monkeypatch, media_dir
):
    import shutil

    def broken_copy(src, dst, *a, **kw):
        raise OSError("read-only media volume")

    monkeypatch.setattr(shutil, "copy2", broken_copy)

    async with fresh_db(tmp_path / "fresh2.db", monkeypatch) as db:
        await db.execute(
            "INSERT INTO site_settings (key, value) VALUES ('home_page_slug', '')"
        )
        await db.commit()

        await seed_welcome_page(db)

        home = await db.execute_fetchall(
            "SELECT value FROM site_settings WHERE key = 'home_page_slug'"
        )
        assert home[0]["value"] == ""  # operator's blank override kept
        count = await db.execute_fetchall("SELECT COUNT(*) AS c FROM pages")
        assert count[0]["c"] == len(WELCOME_LANGUAGES)
        assert not (media_dir / "logo.png").exists()


@pytest.mark.asyncio
async def test_seed_does_not_overwrite_existing_logo(tmp_path, monkeypatch, media_dir):
    media_dir.mkdir()
    (media_dir / "logo.png").write_bytes(b"custom")
    async with fresh_db(tmp_path / "fresh3.db", monkeypatch) as db:
        await seed_welcome_page(db)
    assert (media_dir / "logo.png").read_bytes() == b"custom"


@pytest.mark.asyncio
async def test_startup_rebuild_helpers_backfill_existing_pages(tmp_path, monkeypatch, media_dir):
    async with fresh_db(tmp_path / "rebuild.db", monkeypatch) as db:
        await seed_welcome_page(db)
        page_ids = {r["id"] for r in await db.execute_fetchall("SELECT id FROM pages")}

        # Search index: emptied → rebuilt; already populated → left alone.
        await db.execute("DELETE FROM search_index")
        await db.commit()
        await rebuild_all_search_indexes(db)
        rows = await db.execute_fetchall("SELECT page_id FROM search_index")
        assert {int(r["page_id"]) for r in rows} == page_ids

        # Backlinks: a page that links to another one.
        first, second = sorted(page_ids)[:2]
        target = await db.execute_fetchall("SELECT slug FROM pages WHERE id = ?", (second,))
        await db.execute(
            "UPDATE pages SET content_md = ? WHERE id = ?", (f"See [[{target[0]['slug']}]].", first)
        )
        await db.commit()
        await db.execute("DELETE FROM backlinks")
        await db.commit()
        await rebuild_all_backlinks(db)
        before = await db.execute_fetchall(
            "SELECT source_page_id, target_page_id FROM backlinks ORDER BY 1, 2"
        )
        assert [tuple(r) for r in before] == [(first, second)]
        await db.execute("DELETE FROM backlinks")
        await db.commit()
        await rebuild_all_backlinks(db)
        after = await db.execute_fetchall(
            "SELECT source_page_id, target_page_id FROM backlinks ORDER BY 1, 2"
        )
        assert [tuple(r) for r in after] == [tuple(r) for r in before]
        # Populated → early return, nothing duplicated.
        await rebuild_all_backlinks(db)
        again = await db.execute_fetchall("SELECT COUNT(*) AS c FROM backlinks")
        assert again[0]["c"] == len(before)

        # Media refs: user_version bit 0x1 gates a one-time backfill.
        await db.execute("PRAGMA user_version = 4")
        await rebuild_all_media_refs(db)
        uv = await db.execute_fetchall("PRAGMA user_version")
        assert uv[0]["user_version"] == 5  # other bits preserved


# ── ConnectionPool internals ─────────────────────────────────────────────


@pytest.mark.asyncio
async def test_take_reader_reuses_reader_released_while_waiting(tmp_path):
    pool = ConnectionPool(str(tmp_path / "p.db"), reader_size=2)
    try:
        await pool.get_writer()
        await pool._init_lock.acquire()
        task = asyncio.create_task(pool._take_reader())
        await asyncio.sleep(0)  # task now waits on the init lock
        sentinel = object()
        pool._readers.append(sentinel)
        pool._init_lock.release()
        assert await task is sentinel
        assert pool._reader_count == 0  # no new connection opened
    finally:
        await pool.close()


@pytest.mark.asyncio
async def test_take_reader_invariant_violation(tmp_path):
    pool = ConnectionPool(str(tmp_path / "p.db"), reader_size=1)
    try:
        await pool.get_writer()
        pool._reader_count = 1  # "a reader exists" but none is in the pool
        with pytest.raises(RuntimeError, match="invariant violated"):
            async with pool.acquire_reader():
                pass  # pragma: no cover
    finally:
        await pool.close()


class _FakeConn:
    def __init__(self, fail_execute=False, fail_fetchall=False):
        self.fail_execute = fail_execute
        self.fail_fetchall = fail_fetchall
        self.closed = False
        self.row_factory = None

    async def execute(self, sql):
        if self.fail_execute:
            raise sqlite3.OperationalError("disk I/O error")

    async def execute_fetchall(self, sql):
        if self.fail_fetchall:
            raise sqlite3.OperationalError("database is locked")
        return [("wal",)]

    async def close(self):
        self.closed = True


@pytest.mark.asyncio
async def test_make_connection_closes_half_built_conn(monkeypatch):
    fake = _FakeConn(fail_execute=True)

    async def connect(path):
        return fake

    monkeypatch.setattr(database.aiosqlite, "connect", connect)
    pool = ConnectionPool("/nonexistent/x.db")
    with pytest.raises(sqlite3.OperationalError):
        await pool._make_connection()
    assert fake.closed


@pytest.mark.asyncio
async def test_get_writer_closes_conn_when_journal_probe_fails(monkeypatch):
    fake = _FakeConn(fail_fetchall=True)

    async def connect(path):
        return fake

    monkeypatch.setattr(database.aiosqlite, "connect", connect)
    pool = ConnectionPool("/nonexistent/x.db")
    with pytest.raises(sqlite3.OperationalError):
        await pool.get_writer()
    assert fake.closed
    assert pool._writer is None  # a retry will open a fresh one


@pytest.mark.asyncio
async def test_get_writer_enables_wal_on_new_file(tmp_path):
    path = tmp_path / "walme.db"
    pool = ConnectionPool(str(path))
    try:
        w1 = await pool.get_writer()
        assert await pool.get_writer() is w1  # cached
        rows = await w1.execute_fetchall("PRAGMA journal_mode")
        assert rows[0][0] == "wal"
    finally:
        await pool.close()
    assert os.path.exists(path)


# ── Scope guards ─────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_proxy_raises_after_scope_released():
    async with request_db_context():
        scope = database._request_scope.get()
    assert scope.released
    token = database._request_scope.set(scope)
    try:
        proxy = await get_db()
        with pytest.raises(RuntimeError, match="after the bound connection scope ended"):
            await proxy.execute_fetchall("SELECT 1")
    finally:
        database._request_scope.reset(token)


@pytest.mark.asyncio
async def test_write_transaction_requires_bound_scope():
    token = database._request_scope.set(None)
    try:
        with pytest.raises(RuntimeError, match="outside a request or boot_db_context"):
            async with write_transaction():
                pass  # pragma: no cover
    finally:
        database._request_scope.reset(token)


@pytest.mark.asyncio
async def test_nested_write_transaction_commits_with_outer_and_rolls_back_together():
    db = await get_db()
    async with write_transaction() as outer:
        async with write_transaction() as inner:
            assert inner is outer
            await db.execute(
                "INSERT INTO tags (name) VALUES ('cov-nested-tx-ok')"
            )
    rows = await db.execute_fetchall("SELECT 1 FROM tags WHERE name = 'cov-nested-tx-ok'")
    assert rows

    with pytest.raises(ValueError):
        async with write_transaction():
            async with write_transaction():
                await db.execute(
                    "INSERT INTO tags (name) VALUES ('cov-nested-tx-rollback')"
                )
            raise ValueError("outer fails after inner block")
    rows = await db.execute_fetchall(
        "SELECT 1 FROM tags WHERE name = 'cov-nested-tx-rollback'"
    )
    assert rows == []

    async with write_transaction():
        await db.execute("DELETE FROM tags WHERE name = 'cov-nested-tx-ok'")
