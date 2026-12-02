"""Scheduled backups written to a directory on the server, plus the .zip
format shared with the manual download in routers/backup.py.

Settings live in `site_settings` under backup_* keys but are kept out of
services/site_settings.py on purpose: that module feeds the anonymous
GET /api/settings, and the backup path is not for visitors.

When the last backup happened is read from the newest backup file's name, so
pointing the directory somewhere empty triggers a backup on the next check.
"""
import asyncio
import logging
import re
import sqlite3
import tempfile
import time
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from app.config import settings
from app.database import get_db, request_db_context, write_transaction

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 300
# Give startup (migrations, seeding) room before the first backup.
INITIAL_DELAY_SECONDS = 60
# A failing directory is retried hourly instead of on every check, so a broken
# mount doesn't flood the log every five minutes.
RETRY_AFTER = timedelta(hours=1)

INTERVAL_HOURS_RANGE = (1, 720)
KEEP_RANGE = (1, 100)
DEFAULT_INTERVAL_HOURS = 24
DEFAULT_KEEP = 7

# The container's writable layer; a backup dir on the same device is lost
# when the container is recreated.
CONTAINER_ROOT = Path("/")

_NAME_RE = re.compile(r"just-wiki-backup-(\d{8}T\d{6}Z)\.zip")
# Pre-upgrade backups use another prefix so rotation, which only looks at
# _NAME_RE, never removes them.
_PRE_UPGRADE_PREFIX = "just-wiki-before-"
_UNSAFE_NAME_CHARS = re.compile(r"[^A-Za-z0-9._-]")
_NAME_TIME_FORMAT = "%Y%m%dT%H%M%SZ"
_WRITE_TEST_NAME = ".just-wiki-write-test"


@dataclass(frozen=True)
class BackupConfig:
    enabled: bool
    interval_hours: int
    keep: int
    dir: Path


@dataclass(frozen=True)
class BackupFile:
    name: str
    size: int
    created_at: datetime


class BackupDirError(Exception):
    def __init__(self, code: str, message: str = ""):
        super().__init__(message or code)
        self.code = code
        self.message = message


class BackupBusy(Exception):
    pass


_lock = asyncio.Lock()
_last_error: Optional[dict] = None
_last_failure_at: Optional[datetime] = None


def reset_state() -> None:
    global _lock, _last_error, _last_failure_at
    _lock = asyncio.Lock()
    _last_error = None
    _last_failure_at = None


def default_dir() -> Path:
    return Path(settings.DATA_DIR).resolve() / "backups"


def _clamp(raw: Optional[str], default: int, bounds: tuple[int, int]) -> int:
    try:
        value = int(raw) if raw is not None else default
    except ValueError:
        return default
    return min(max(value, bounds[0]), bounds[1])


async def read_config() -> BackupConfig:
    db = await get_db()
    rows = await db.execute_fetchall(
        "SELECT key, value FROM site_settings WHERE key IN "
        "('backup_enabled', 'backup_interval_hours', 'backup_keep', 'backup_dir')"
    )
    values = {r["key"]: r["value"] for r in rows}
    return BackupConfig(
        enabled=values.get("backup_enabled", "1") == "1",
        interval_hours=_clamp(
            values.get("backup_interval_hours"), DEFAULT_INTERVAL_HOURS, INTERVAL_HOURS_RANGE
        ),
        keep=_clamp(values.get("backup_keep"), DEFAULT_KEEP, KEEP_RANGE),
        dir=Path(values["backup_dir"]) if values.get("backup_dir") else default_dir(),
    )


def _prepare_dir(raw: str) -> Path:
    path = Path(raw)
    if not path.is_absolute():
        raise BackupDirError("dir_not_absolute")
    path = path.resolve()
    # Media files are listed into every backup and served at /api/media, so
    # backups stored there would nest into each other and be downloadable.
    if path.is_relative_to(Path(settings.MEDIA_DIR).resolve()):
        raise BackupDirError("dir_inside_media")
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / _WRITE_TEST_NAME
        probe.write_bytes(b"")
        probe.unlink()
    except OSError as exc:
        raise BackupDirError("dir_not_writable", str(exc)) from exc
    return path


async def save_config(
    *,
    enabled: Optional[bool] = None,
    interval_hours: Optional[int] = None,
    keep: Optional[int] = None,
    dir: Optional[str] = None,
) -> None:
    """Persist the given fields; raises BackupDirError before saving anything."""
    updates: dict[str, Optional[str]] = {}
    if dir is not None:
        raw = dir.strip()
        updates["backup_dir"] = str(await asyncio.to_thread(_prepare_dir, raw)) if raw else None
    if enabled is not None:
        updates["backup_enabled"] = "1" if enabled else "0"
    if interval_hours is not None:
        updates["backup_interval_hours"] = str(interval_hours)
    if keep is not None:
        updates["backup_keep"] = str(keep)

    db = await get_db()
    async with write_transaction(db):
        for key, value in updates.items():
            if value is None:
                await db.execute("DELETE FROM site_settings WHERE key = ?", (key,))
                continue
            await db.execute(
                """INSERT INTO site_settings (key, value, updated_at)
                   VALUES (?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(key) DO UPDATE SET
                       value = excluded.value,
                       updated_at = CURRENT_TIMESTAMP""",
                (key, value),
            )


def is_backup_name(name: str) -> bool:
    return _NAME_RE.fullmatch(name) is not None


def list_backups(directory: Path) -> list[BackupFile]:
    """Backups in `directory`, newest first. Other files are ignored."""
    if not directory.exists():
        return []
    found = []
    for entry in directory.iterdir():
        match = _NAME_RE.fullmatch(entry.name)
        if not match or not entry.is_file():
            continue
        created = datetime.strptime(match.group(1), _NAME_TIME_FORMAT).replace(tzinfo=timezone.utc)
        found.append(BackupFile(entry.name, entry.stat().st_size, created))
    found.sort(key=lambda b: b.created_at, reverse=True)
    return found


def _device_of(path: Path) -> Optional[int]:
    # The backup dir may not exist yet (the default before its first
    # backup); it will be created on the nearest existing ancestor's device.
    for candidate in (path, *path.parents):
        try:
            return candidate.stat().st_dev
        except OSError:
            continue
    return None


def dir_warnings(directory: Path) -> list[str]:
    device = _device_of(directory)
    if device is None:
        return []
    warnings = []
    if device == _device_of(Path(settings.DB_PATH).resolve().parent):
        warnings.append("same_disk")
    if settings.RUNNING_IN_DOCKER and device == _device_of(CONTAINER_ROOT):
        warnings.append("not_on_volume")
    return warnings


def _snapshot_db(dest: Path) -> None:
    db_path = Path(settings.DB_PATH)
    if not db_path.is_file():
        raise FileNotFoundError(f"Database file not found: {db_path}")
    # The backup API copies a consistent snapshot while the app keeps
    # writing; copying the file itself could catch a half-applied WAL.
    src = sqlite3.connect(str(db_path))
    try:
        dst = sqlite3.connect(str(dest))
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()


def write_backup_zip(dest: Path) -> None:
    """Write the database and media files to `dest` in the restorable format."""
    media_dir = Path(settings.MEDIA_DIR)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".just-wiki-staging-") as staging:
        snapshot = Path(staging) / "just-wiki.db"
        _snapshot_db(snapshot)
        with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(snapshot, "just-wiki.db")
            if media_dir.exists():
                for fpath in media_dir.iterdir():
                    if fpath.is_file():
                        zf.write(fpath, f"media/{fpath.name}")


def _create_and_prune(directory: Path, keep: int) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    while True:
        name = f"just-wiki-backup-{datetime.now(timezone.utc).strftime(_NAME_TIME_FORMAT)}.zip"
        if not (directory / name).exists():
            break
        # Names carry whole seconds; wait out a backup made this same second.
        time.sleep(1)
    partial = directory / f".{name}.partial"
    try:
        write_backup_zip(partial)
        partial.replace(directory / name)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    # Only after the new backup is in place, so a failure never costs one.
    for old in list_backups(directory)[keep:]:
        try:
            (directory / old.name).unlink()
        except OSError:
            logger.exception("Could not remove old backup %s", old.name)


def _write_pre_upgrade_backup(directory: Path, version: str) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime(_NAME_TIME_FORMAT)
    dest = directory / f"{_PRE_UPGRADE_PREFIX}{_UNSAFE_NAME_CHARS.sub('-', version)}-{stamp}.zip"
    partial = directory / f".{dest.name}.partial"
    try:
        write_backup_zip(partial)
        partial.replace(dest)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return dest


async def _backup_dir_for_boot() -> Path:
    try:
        return (await read_config()).dir
    except sqlite3.OperationalError:
        # Databases older than the site_settings table have no folder chosen.
        return default_dir()


async def backup_before_migrations() -> Optional[Path]:
    """Back the database and media up before startup migrates the schema.

    Runs before init_db touches the database. Returns the backup's path, or
    None when there is nothing to migrate. Raises RuntimeError, after
    logging what went wrong and what to do, when the backup can't be written:
    an upgrade without a way back is not worth starting.
    """
    from app import __version__
    from app.migrations import pending_migrations

    pending = await pending_migrations(await get_db())
    if not pending:
        return None
    directory = await _backup_dir_for_boot()
    try:
        path = await asyncio.to_thread(_write_pre_upgrade_backup, directory, __version__)
    except Exception as exc:
        message = (
            f"Could not back up the database before upgrading it to {__version__} "
            f"(pending migrations {pending[0]}-{pending[-1]}): writing to {directory} "
            f"failed: {exc}. Nothing was migrated and JustWiki will not start. "
            f"Make {directory} writable and leave room for a copy of the database "
            "and media, then restart. To use the default folder "
            f"{default_dir()} instead, clear the chosen one with: "
            f"sqlite3 {settings.DB_PATH} \"DELETE FROM site_settings WHERE key = 'backup_dir'\""
        )
        logger.error(message)
        raise RuntimeError(message) from exc
    logger.info("Backed up the database before migrating it: %s", path)
    return path


async def run_backup() -> None:
    """Write one backup now and prune old ones. Raises BackupBusy if one is
    already running, or the underlying error if writing fails."""
    global _last_error, _last_failure_at
    if _lock.locked():
        raise BackupBusy()
    async with _lock:
        config = await read_config()
        try:
            await asyncio.to_thread(_create_and_prune, config.dir, config.keep)
        except Exception as exc:
            now = datetime.now(timezone.utc)
            _last_failure_at = now
            _last_error = {"at": now.isoformat(), "message": str(exc) or type(exc).__name__}
            logger.exception("Backup to %s failed", config.dir)
            raise
        _last_error = None
        _last_failure_at = None


async def run_if_due() -> bool:
    """Back up if scheduled backups are on and the interval has passed.
    Returns whether a backup was written."""
    config = await read_config()
    if not config.enabled:
        return False
    now = datetime.now(timezone.utc)
    if _last_failure_at is not None and now - _last_failure_at < RETRY_AFTER:
        return False
    try:
        backups = await asyncio.to_thread(list_backups, config.dir)
    except OSError:
        # Unreadable dir: attempt anyway so the failure is recorded and shown.
        backups = []
    if backups and now - backups[0].created_at < timedelta(hours=config.interval_hours):
        return False
    try:
        await run_backup()
    except Exception:
        return False
    return True


async def status() -> dict:
    config = await read_config()
    backups: list[BackupFile] = []
    list_error = None
    try:
        backups = await asyncio.to_thread(list_backups, config.dir)
    except OSError as exc:
        list_error = str(exc)
    return {
        "enabled": config.enabled,
        "interval_hours": config.interval_hours,
        "keep": config.keep,
        "dir": str(config.dir),
        "default_dir": str(default_dir()),
        "warnings": await asyncio.to_thread(dir_warnings, config.dir),
        "running": _lock.locked(),
        "last_success_at": backups[0].created_at.isoformat() if backups else None,
        "error": _last_error,
        "list_error": list_error,
        "backups": [
            {"name": b.name, "size": b.size, "created_at": b.created_at.isoformat()}
            for b in backups
        ],
    }


async def backup_loop() -> None:
    """Background task started from the app lifespan."""
    await asyncio.sleep(INITIAL_DELAY_SECONDS)
    while True:
        try:
            async with request_db_context():
                if await run_if_due():
                    logger.info("Scheduled backup written")
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Scheduled backup check failed")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)
