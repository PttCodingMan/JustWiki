import asyncio
import io
import os
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from app.auth import require_admin
from app.config import settings
from app.database import boot_db_context, close_db, get_db, init_db
from app.migrations import DatabaseTooOld, pending_migrations
from app.services import auto_backup, git_backup
from app.services.acl import invalidate_readable_cache
from app.services.git_remote import RemoteConfigError

router = APIRouter(prefix="/api/backup", tags=["backup"])


@router.get("")
async def create_backup(user=Depends(require_admin)):
    """Create a .zip backup containing the DB and media files."""
    data_dir = Path(settings.DATA_DIR)
    fd, tmp_name = tempfile.mkstemp(dir=data_dir, prefix=".download-", suffix=".zip")
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        await asyncio.to_thread(auto_backup.write_backup_zip, tmp)
    except FileNotFoundError:
        tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Database file not found")
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return FileResponse(
        tmp,
        media_type="application/zip",
        filename="just-wiki-backup.zip",
        background=BackgroundTask(tmp.unlink, missing_ok=True),
    )


class AutoBackupUpdate(BaseModel):
    enabled: Optional[bool] = None
    interval_hours: Optional[int] = Field(
        default=None,
        ge=auto_backup.INTERVAL_HOURS_RANGE[0],
        le=auto_backup.INTERVAL_HOURS_RANGE[1],
    )
    keep: Optional[int] = Field(
        default=None, ge=auto_backup.KEEP_RANGE[0], le=auto_backup.KEEP_RANGE[1]
    )
    # '' resets to the default directory under DATA_DIR.
    dir: Optional[str] = Field(default=None, max_length=1024)


@router.get("/auto")
async def get_auto_backup(user=Depends(require_admin)):
    return await auto_backup.status()


@router.put("/auto")
async def update_auto_backup(body: AutoBackupUpdate, user=Depends(require_admin)):
    try:
        await auto_backup.save_config(**body.model_dump(exclude_none=True))
    except auto_backup.BackupDirError as exc:
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": exc.message})
    return await auto_backup.status()


@router.post("/auto/run")
async def run_auto_backup(user=Depends(require_admin)):
    try:
        await auto_backup.run_backup()
    except auto_backup.BackupBusy:
        raise HTTPException(status_code=409, detail={"code": "backup_running", "message": ""})
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail={"code": "backup_failed", "message": str(exc) or type(exc).__name__},
        )
    return await auto_backup.status()


@router.get("/auto/files/{name}")
async def download_auto_backup(name: str, user=Depends(require_admin)):
    if not auto_backup.is_backup_name(name):
        raise HTTPException(status_code=404, detail="Backup not found")
    path = (await auto_backup.read_config()).dir / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    return FileResponse(path, media_type="application/zip", filename=name)



class GitBackupUpdate(BaseModel):
    enabled: Optional[bool] = None
    # '' clears the remote.
    remote: Optional[str] = Field(default=None, max_length=2048)
    branch: Optional[str] = Field(default=None, max_length=255)
    # Omitted keeps the saved token; '' clears it.
    token: Optional[str] = Field(default=None, max_length=4096)
    interval_hours: Optional[int] = Field(
        default=None,
        ge=git_backup.INTERVAL_HOURS_RANGE[0],
        le=git_backup.INTERVAL_HOURS_RANGE[1],
    )


@router.get("/git")
async def get_git_backup(user=Depends(require_admin)):
    return await git_backup.status()


@router.put("/git")
async def update_git_backup(body: GitBackupUpdate, user=Depends(require_admin)):
    try:
        await git_backup.save_config(**body.model_dump(exclude_none=True))
    except RemoteConfigError as exc:
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": ""})
    return await git_backup.status()


@router.post("/git/run")
async def run_git_backup(user=Depends(require_admin)):
    try:
        await git_backup.run_backup()
    except git_backup.GitBackupBusy:
        raise HTTPException(status_code=409, detail={"code": "backup_running", "message": ""})
    except RemoteConfigError as exc:
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": ""})
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail={"code": "backup_failed", "message": str(exc) or type(exc).__name__},
        )
    return await git_backup.status()


async def _require_restorable(candidate: Path) -> None:
    """Refuse a backup from a version this release can no longer upgrade."""
    try:
        async with aiosqlite.connect(candidate) as conn:
            conn.row_factory = aiosqlite.Row
            await pending_migrations(conn)
    except DatabaseTooOld:
        raise HTTPException(
            status_code=400,
            detail=(
                "This backup was made by a JustWiki version older than 0.1.11, which this "
                "version can no longer upgrade. Nothing was changed. Restore it into "
                "JustWiki 1.4.0, make a new backup there, and restore that one instead."
            ),
        )

# Raises the app-wide request body cap (main.MAX_REQUEST_BODY) for this route;
# a little headroom over the file limit below for multipart overhead.
@router.post("/restore", max_body_size=505 * 1024 * 1024)
async def restore_backup(
    file: UploadFile = File(...),
    user=Depends(require_admin),
):
    """Restore from a .zip backup. Replaces DB and media."""
    if not file.filename.endswith(".zip"):
        raise HTTPException(status_code=400, detail="File must be a .zip")

    content = await file.read()
    max_restore_size = 500 * 1024 * 1024  # 500 MB
    if len(content) > max_restore_size:
        raise HTTPException(status_code=413, detail="Backup file too large (max 500 MB)")
    try:
        zf = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Invalid zip file")

    names = zf.namelist()
    if "just-wiki.db" not in names:
        raise HTTPException(status_code=400, detail="Zip must contain just-wiki.db")

    db_path = Path(settings.DB_PATH)
    media_dir = Path(settings.MEDIA_DIR)

    # Write DB to a temp file first and validate it. Only once we're sure the
    # candidate opens cleanly and passes integrity_check do we replace the live
    # DB. This protects against partial writes, truncated zips, non-SQLite
    # contents, and corrupt SQLite files.
    tmp_db = db_path.with_suffix(".db.tmp")
    # Clean up any leftover from a previous failed restore.
    if tmp_db.exists():
        try:
            tmp_db.unlink()
        except OSError:
            pass

    try:
        with zf.open("just-wiki.db") as src, open(tmp_db, "wb") as dst:
            shutil.copyfileobj(src, dst)

        # Validate the candidate DB before touching the live one.
        try:
            conn = sqlite3.connect(str(tmp_db))
            try:
                cur = conn.execute("PRAGMA integrity_check")
                result = cur.fetchone()
                if not result or result[0] != "ok":
                    raise HTTPException(
                        status_code=400,
                        detail="Backup database failed integrity check",
                    )
            finally:
                conn.close()
        except sqlite3.DatabaseError:
            raise HTTPException(
                status_code=400,
                detail="Backup file does not contain a valid SQLite database",
            )

        # 換上去之後 init_db 才拒絕的話，網站會停在一個無法升級、重啟也起不來的資料庫上
        await _require_restorable(tmp_db)

        # Flush the WAL back into the main DB file before copying. Without
        # this, the safety copy would miss any committed-but-not-checkpointed
        # transactions and would not be a faithful recovery snapshot.
        live_db = await get_db()
        await live_db.execute("PRAGMA wal_checkpoint(TRUNCATE)")

        # Keep a safety copy of the current DB so an admin can recover by hand
        # if the freshly-initialized connection later refuses the restored
        # file. .pre-restore is intentionally a plain copy, not a rename, so
        # the live file is untouched until the final atomic replace below.
        if db_path.exists():
            safety = db_path.with_suffix(".db.pre-restore")
            try:
                shutil.copy2(db_path, safety)
            except OSError:
                pass

        # Close current DB connection just before swapping files, so the OS
        # handle doesn't hold the old file open during the replace.
        await close_db()

        tmp_db.replace(db_path)
    except HTTPException:
        if tmp_db.exists():
            try:
                tmp_db.unlink()
            except OSError:
                pass
        raise
    except Exception:
        if tmp_db.exists():
            try:
                tmp_db.unlink()
            except OSError:
                pass
        raise

    # Restore media files (with Zip Slip protection)
    media_dir.mkdir(parents=True, exist_ok=True)
    resolved_media = media_dir.resolve()
    for name in names:
        if name.startswith("media/") and not name.endswith("/"):
            fname = name.split("/", 1)[1]
            target = (media_dir / fname).resolve()
            # Prevent path traversal: target must stay strictly within
            # media_dir. `is_relative_to` handles edge cases like adjacent
            # dirs that share a prefix (`/data/med` vs `/data/media`),
            # which a naive string startswith would miss.
            if not target.is_relative_to(resolved_media):
                continue  # skip malicious entries silently
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(name) as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)

    zf.close()

    # Re-initialize against the restored file. The request's own reader was
    # closed with the old pool, so bind the new pool's writer explicitly —
    # otherwise init_db (migrations, FTS rebuild) would not reach the new DB.
    async with boot_db_context():
        await init_db()

    # 還原後頁面 id 與權限都換了，舊資料庫算出的可讀頁面快取必須清掉
    invalidate_readable_cache()

    return {"status": "ok", "message": "Backup restored successfully"}
