"""Backup/restore edge cases: validation failures, temp-file cleanup,
Zip Slip protection, media round-trip.

Media is redirected to a per-test tmp dir so the dev data/media folder is
never touched. Successful restores re-install a snapshot of the live test
DB taken in the same test, so later tests see the same data.
"""
import contextlib
import io
import sqlite3
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.config import settings
from app.routers import backup as backup_module


def _zip(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


def _upload(content: bytes, name: str = "backup.zip"):
    return {"file": (name, content, "application/zip")}


@pytest.fixture
def media_dir(tmp_path, monkeypatch):
    d = tmp_path / "media"
    d.mkdir()
    monkeypatch.setattr(settings, "MEDIA_DIR", str(d))
    return d


@pytest.fixture
def tmp_db_path():
    p = Path(settings.DB_PATH).with_suffix(".db.tmp")
    yield p
    if p.is_dir():
        p.rmdir()
    elif p.exists():
        p.unlink()


@pytest.fixture
def safety_copy():
    p = Path(settings.DB_PATH).with_suffix(".db.pre-restore")
    if p.exists():  # left behind by an earlier restore test
        p.unlink()
    yield p
    if p.exists():
        p.unlink()


# ── GET /api/backup ──────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_backup_includes_media_files_only(admin_client, media_dir):
    (media_dir / "pic.png").write_bytes(b"PNGDATA")
    (media_dir / "nested").mkdir()
    (media_dir / "nested" / "skip.txt").write_text("not top-level")

    res = await admin_client.get("/api/backup")
    assert res.status_code == 200
    assert "just-wiki-backup.zip" in res.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(res.content)) as zf:
        names = set(zf.namelist())
        assert names == {"just-wiki.db", "media/pic.png"}
        assert zf.read("media/pic.png") == b"PNGDATA"
        assert zf.read("just-wiki.db")[:16] == b"SQLite format 3\x00"


@pytest.mark.asyncio
async def test_backup_500_when_db_file_missing(admin_client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DB_PATH", str(tmp_path / "gone.db"))
    res = await admin_client.get("/api/backup")
    assert res.status_code == 500
    assert res.json()["detail"] == "Database file not found"


@pytest.mark.asyncio
async def test_backup_requires_admin(auth_client):
    assert (await auth_client.get("/api/backup")).status_code == 403
    res = await auth_client.post("/api/backup/restore", files=_upload(_zip({"x": b""})))
    assert res.status_code == 403


# ── POST /api/backup/restore: rejections before the live DB is touched ──


@pytest.mark.asyncio
async def test_restore_rejects_non_zip_filename(admin_client):
    res = await admin_client.post("/api/backup/restore", files=_upload(b"x", "backup.tar"))
    assert res.status_code == 400
    assert res.json()["detail"] == "File must be a .zip"


@pytest.mark.asyncio
async def test_restore_rejects_oversized_upload(admin_client, monkeypatch):
    class FakeBytes(bytes):
        def __len__(self):
            return 500 * 1024 * 1024 + 1

    from starlette.datastructures import UploadFile as StarletteUploadFile

    real_read = StarletteUploadFile.read

    async def big_read(self, *args, **kwargs):
        return FakeBytes(await real_read(self, *args, **kwargs))

    monkeypatch.setattr(StarletteUploadFile, "read", big_read)
    res = await admin_client.post("/api/backup/restore", files=_upload(b"small"))
    assert res.status_code == 413
    assert "too large" in res.json()["detail"]


@pytest.mark.asyncio
async def test_restore_rejects_corrupt_zip(admin_client):
    res = await admin_client.post("/api/backup/restore", files=_upload(b"PK\x03\x04garbage"))
    assert res.status_code == 400
    assert res.json()["detail"] == "Invalid zip file"


@pytest.mark.asyncio
async def test_restore_requires_db_entry(admin_client):
    res = await admin_client.post(
        "/api/backup/restore", files=_upload(_zip({"media/a.png": b"x"}))
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "Zip must contain just-wiki.db"


@pytest.mark.asyncio
async def test_restore_rejects_non_sqlite_and_cleans_tmp(admin_client, tmp_db_path):
    res = await admin_client.post(
        "/api/backup/restore",
        files=_upload(_zip({"just-wiki.db": b"definitely not sqlite" * 50})),
    )
    assert res.status_code == 400
    assert "valid SQLite" in res.json()["detail"]
    assert not tmp_db_path.exists()


def _sqlite_bytes(path: Path, statements: list[str]) -> bytes:
    with contextlib.closing(sqlite3.connect(path)) as conn:
        for statement in statements:
            conn.execute(statement)
        conn.commit()
    return path.read_bytes()


@pytest.mark.asyncio
async def test_restore_refuses_a_backup_too_old_to_upgrade_and_keeps_the_live_db(
    admin_client, tmp_db_path, safety_copy, tmp_path
):
    # 0.1.10 的備份：ledger 只跑到 v12，這一版已經沒有能升級它的 migration
    old_db = _sqlite_bytes(tmp_path / "old.db", [
        "CREATE TABLE pages (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, content_md TEXT)",
        "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL)",
        *[f"INSERT INTO schema_migrations VALUES ({v}, 'old')" for v in range(1, 13)],
    ])
    live_before = Path(settings.DB_PATH).read_bytes()

    res = await admin_client.post(
        "/api/backup/restore", files=_upload(_zip({"just-wiki.db": old_db}))
    )

    assert res.status_code == 400
    assert "0.1.11" in res.json()["detail"]
    assert not tmp_db_path.exists()
    assert not safety_copy.exists()
    assert Path(settings.DB_PATH).read_bytes() == live_before
    assert (await admin_client.get("/api/pages")).status_code == 200


@pytest.mark.asyncio
async def test_restore_rejects_failed_integrity_check(
    admin_client, tmp_db_path, monkeypatch
):
    """integrity_check returning anything but 'ok' aborts the restore."""

    class Cursor:
        def fetchone(self):
            return ("*** in database main ***\nPage 3: btreeInitPage() returns error",)

    class Conn:
        closed = False

        def execute(self, sql):
            assert sql == "PRAGMA integrity_check"
            return Cursor()

        def close(self):
            Conn.closed = True

    fake_sqlite = SimpleNamespace(connect=lambda path: Conn(), DatabaseError=sqlite3.DatabaseError)
    monkeypatch.setattr(backup_module, "sqlite3", fake_sqlite)

    res = await admin_client.post(
        "/api/backup/restore", files=_upload(_zip({"just-wiki.db": b"whatever"}))
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "Backup database failed integrity check"
    assert Conn.closed
    assert not tmp_db_path.exists()


@pytest.mark.asyncio
async def test_restore_unexpected_error_cleans_up_and_propagates(
    admin_client, tmp_db_path
):
    """A leftover .db.tmp that can't be removed (here: a directory) makes
    the copy fail with a non-HTTP error; the handler re-raises it."""
    tmp_db_path.mkdir()
    with pytest.raises(IsADirectoryError):
        await admin_client.post(
            "/api/backup/restore",
            files=_upload(_zip({"just-wiki.db": b"x"})),
        )
    # The live DB is untouched and still usable.
    res = await admin_client.get("/api/pages")
    assert res.status_code == 200


# ── Successful restore paths ─────────────────────────────────────────────


@pytest.mark.asyncio
async def test_restore_round_trip_media_zip_slip_and_stale_tmp(
    admin_client, media_dir, tmp_db_path, safety_copy, monkeypatch
):
    snapshot = await admin_client.get("/api/backup")
    assert snapshot.status_code == 200
    with zipfile.ZipFile(io.BytesIO(snapshot.content)) as zf:
        db_bytes = zf.read("just-wiki.db")

    # A stale temp file from an earlier failed restore is cleaned up first.
    tmp_db_path.write_bytes(b"stale")
    # Safety-copy failure is tolerated.
    real_copy2 = backup_module.shutil.copy2

    def flaky_copy2(src, dst, *a, **kw):
        if str(dst).endswith(".pre-restore"):
            raise OSError("disk full")
        return real_copy2(src, dst, *a, **kw)

    monkeypatch.setattr(backup_module.shutil, "copy2", flaky_copy2)

    payload = _zip(
        {
            "just-wiki.db": db_bytes,
            "media/ok.png": b"OK",
            "media/sub/deep.png": b"DEEP",
            "media/../escaped.txt": b"evil",
            "media/dir/": b"",
        }
    )
    res = await admin_client.post("/api/backup/restore", files=_upload(payload))
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "ok"

    assert (media_dir / "ok.png").read_bytes() == b"OK"
    assert (media_dir / "sub" / "deep.png").read_bytes() == b"DEEP"
    # Zip Slip entry skipped.
    assert not (media_dir.parent / "escaped.txt").exists()
    assert not tmp_db_path.exists()
    assert not safety_copy.exists()

    # Restored DB is live and serving.
    assert (await admin_client.get("/api/pages")).status_code == 200


@pytest.mark.asyncio
async def test_restore_writes_safety_copy(admin_client, media_dir, safety_copy):
    snapshot = await admin_client.get("/api/backup")
    res = await admin_client.post("/api/backup/restore", files=_upload(snapshot.content))
    assert res.status_code == 200
    assert safety_copy.exists()
    with contextlib.closing(sqlite3.connect(str(safety_copy))) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


@pytest.mark.asyncio
async def test_restore_migrates_the_restored_file(admin_client, media_dir, safety_copy, tmp_path):
    """init_db after a restore must run against the restored DB, not the old
    file still held by the request's reader: a table missing from the backup
    is recreated in the live file right away, not at the next restart."""
    snapshot = await admin_client.get("/api/backup")
    with zipfile.ZipFile(io.BytesIO(snapshot.content)) as zf:
        db_bytes = zf.read("just-wiki.db")
    old_db = tmp_path / "old.db"
    old_db.write_bytes(db_bytes)
    with contextlib.closing(sqlite3.connect(str(old_db))) as conn:
        conn.execute("DROP TABLE view_dedup")
        conn.commit()

    res = await admin_client.post(
        "/api/backup/restore", files=_upload(_zip({"just-wiki.db": old_db.read_bytes()}))
    )
    assert res.status_code == 200
    with contextlib.closing(sqlite3.connect(settings.DB_PATH)) as conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "view_dedup" in tables
