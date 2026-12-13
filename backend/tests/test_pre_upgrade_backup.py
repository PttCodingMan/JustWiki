"""Startup backs the database up before running pending migrations."""
import contextlib
import logging
import shutil
import sqlite3
import zipfile
from pathlib import Path

import pytest
from pydantic import SecretStr

from app import __version__, main
from app.config import settings
from app.database import close_db
from app.main import app
from app.migrations import MIGRATIONS
from app.services import auto_backup

FIXTURE = Path(__file__).parent / "fixtures" / "upgrade" / "v0.1.11"
ADMIN_PASSWORD = "Upgrade-Admin-Pass-1"


@pytest.fixture
async def old_install(tmp_path, monkeypatch):
    """A data directory written by v0.1.11, wired up as the app's data dir."""
    data = tmp_path / "data"
    data.mkdir()
    shutil.copy(FIXTURE / "just-wiki.db", data / "just-wiki.db")
    shutil.copytree(FIXTURE / "media", data / "media")

    await close_db()
    monkeypatch.setattr(settings, "DB_PATH", str(data / "just-wiki.db"))
    monkeypatch.setattr(settings, "MEDIA_DIR", str(data / "media"))
    monkeypatch.setattr(settings, "DATA_DIR", str(data))
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", False)
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:8000")
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "")
    monkeypatch.setattr(settings, "SECRET_KEY", SecretStr("p" * 48))
    monkeypatch.setattr(settings, "ADMIN_USER", "admin")
    monkeypatch.setattr(settings, "ADMIN_PASS", SecretStr(ADMIN_PASSWORD))
    auto_backup.reset_state()
    yield data
    await close_db()


def _applied(db_path: Path) -> set[int]:
    with sqlite3.connect(db_path) as conn:
        return {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}


def _pre_upgrade_backups(directory: Path) -> list[Path]:
    return sorted(directory.glob("just-wiki-before-*.zip")) if directory.exists() else []


def _set_backup_dir(db_path: Path, directory: str) -> None:
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO site_settings (key, value) VALUES ('backup_dir', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (directory,),
        )


@contextlib.asynccontextmanager
async def _boot():
    async with main.lifespan(app):
        yield


async def test_backs_up_the_old_database_before_migrating(old_install):
    db_path = old_install / "just-wiki.db"
    applied_before = _applied(db_path)
    assert not {v for v, _, _ in MIGRATIONS} <= applied_before
    # 遷移本身也可能新增 media（例如 Draw.io 圖表轉成 SVG），備份只會有遷移前的檔案
    media_before = {f"media/{p.name}" for p in (old_install / "media").iterdir()}

    async with _boot():
        pass

    backups = _pre_upgrade_backups(old_install / "backups")
    assert len(backups) == 1
    assert backups[0].name.startswith(f"just-wiki-before-{__version__}-")
    with zipfile.ZipFile(backups[0]) as zf:
        names = set(zf.namelist())
        assert "just-wiki.db" in names
        assert media_before <= names
        zf.extract("just-wiki.db", old_install / "extracted")
    # 備份裡是遷移前的資料庫
    assert _applied(old_install / "extracted" / "just-wiki.db") == applied_before
    assert {v for v, _, _ in MIGRATIONS} <= _applied(db_path)


async def test_backup_goes_to_the_configured_backup_folder(old_install, tmp_path):
    chosen = tmp_path / "elsewhere"
    _set_backup_dir(old_install / "just-wiki.db", str(chosen))

    async with _boot():
        pass

    assert len(_pre_upgrade_backups(chosen)) == 1
    assert _pre_upgrade_backups(old_install / "backups") == []


async def test_rotation_never_removes_the_pre_upgrade_backup(old_install):
    async with _boot():
        pass
    folder = old_install / "backups"
    pre_upgrade = _pre_upgrade_backups(folder)
    assert len(pre_upgrade) == 1

    for _ in range(2):
        auto_backup._create_and_prune(folder, keep=1)

    assert _pre_upgrade_backups(folder) == pre_upgrade
    assert len(auto_backup.list_backups(folder)) == 1


async def test_no_backup_when_nothing_to_migrate(old_install):
    async with _boot():
        pass
    folder = old_install / "backups"
    for backup in _pre_upgrade_backups(folder):
        backup.unlink()

    async with _boot():
        pass

    assert _pre_upgrade_backups(folder) == []


async def test_no_backup_for_a_new_install(old_install):
    for f in old_install.glob("just-wiki.db*"):
        f.unlink()

    async with _boot():
        pass

    assert _pre_upgrade_backups(old_install / "backups") == []


async def test_failed_backup_stops_startup_before_migrating(old_install, tmp_path, caplog):
    db_path = old_install / "just-wiki.db"
    applied_before = _applied(db_path)
    blocker = tmp_path / "not-a-folder"
    blocker.write_text("")
    _set_backup_dir(db_path, str(blocker / "backups"))

    with caplog.at_level(logging.ERROR), pytest.raises(RuntimeError, match="backup"):
        async with _boot():
            pass

    assert _applied(db_path) == applied_before
    log = caplog.text
    assert str(blocker / "backups") in log
    # 寫明怎麼處理：修好資料夾，或清掉設定改回預設資料夾
    assert "backup_dir" in log
    assert "restart" in log.lower()
