"""同步目標：定時把指定範圍的頁面推到 git repo，給唯讀鏡像站讀。

輸出格式有兩種：jw 頁面檔（sync_export.py），或公開頁面建成的靜態網站（static_publish.py）。
推送沿用 Git 備份的 services/git_remote.py；物件放在 DATA_DIR/git-sync 這個本地 bare
repo，每個目標用自己的 ref 追蹤遠端。執行狀態（最近錯誤、最後成功時間）放在記憶體，
重啟後最後成功時間從 ref 上最後一個 commit 推回來，和 Git 備份相同。
"""
import asyncio
import logging
import sqlite3
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Optional

from app.config import settings
from app.database import get_db, request_db_context, write_transaction
from app.services import auto_backup, static_publish, sync_export
from app.services.git_remote import (
    LocalRepo,
    RemoteConfigError,
    clean_remote,
    is_insecure,
    tracking_ref,
    validate_branch,
    validate_remote,
)

logger = logging.getLogger(__name__)

REF_NAMESPACE = "justwiki-sync"


class TargetNotFound(Exception):
    pass


class TargetExists(Exception):
    pass


class TargetBusy(Exception):
    pass


@dataclass(frozen=True)
class Target:
    id: int
    name: str
    remote: str
    branch: str
    token: str
    scope_kind: str
    scope_slug: Optional[str]
    interval_hours: int
    enabled: bool
    format: str
    site_url: Optional[str]

    @property
    def ref(self) -> str:
        return tracking_ref(REF_NAMESPACE, self.remote, self.branch)


_locks: dict[int, asyncio.Lock] = {}
_errors: dict[int, dict] = {}
_failed_at: dict[int, datetime] = {}
# id → (ref, 時間)：內容沒變的執行不會移動 ref，所以成功時間另外記
_succeeded_at: dict[int, tuple[str, datetime]] = {}


def reset_state() -> None:
    _locks.clear()
    _errors.clear()
    _failed_at.clear()
    _succeeded_at.clear()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def repo_dir() -> Path:
    return Path(settings.DATA_DIR).resolve() / "git-sync"


def _repo() -> LocalRepo:
    return LocalRepo(repo_dir())


def _target(row) -> Target:
    return Target(
        id=row["id"],
        name=row["name"],
        remote=row["remote"],
        branch=row["branch"],
        token=row["token"] or "",
        scope_kind=row["scope_kind"],
        scope_slug=row["scope_slug"],
        interval_hours=row["interval_hours"],
        enabled=bool(row["enabled"]),
        format=row["format"],
        site_url=row["site_url"],
    )


async def list_targets() -> list[Target]:
    db = await get_db()
    return [_target(r) for r in await db.execute_fetchall("SELECT * FROM sync_targets ORDER BY id")]


async def get_target(target_id: int) -> Target:
    db = await get_db()
    rows = await db.execute_fetchall("SELECT * FROM sync_targets WHERE id = ?", (target_id,))
    if not rows:
        raise TargetNotFound()
    return _target(rows[0])


async def _validated(changes: dict, current: Optional[Target]) -> dict:
    """檢查要寫入的欄位，任何一項不合格就在寫入前丟出 RemoteConfigError。"""
    values = {}
    if "name" in changes:
        values["name"] = changes["name"].strip()
        if not values["name"]:
            raise RemoteConfigError("name_required")
    if "remote" in changes:
        values["remote"] = validate_remote(changes["remote"])
        if not values["remote"]:
            raise RemoteConfigError("remote_required")
    if "branch" in changes:
        values["branch"] = await asyncio.to_thread(validate_branch, changes["branch"])
    if "token" in changes:
        values["token"] = changes["token"].strip() or None
    for key in ("interval_hours", "enabled"):
        if key in changes:
            values[key] = changes[key]

    kind = changes.get("scope_kind", current.scope_kind if current else None)
    if "scope_kind" in changes or "scope_slug" in changes:
        values["scope_kind"] = kind
        values["scope_slug"] = None
        if kind == "subtree":
            slug = changes.get("scope_slug", current.scope_slug if current else None)
            db = await get_db()
            found = await db.execute_fetchall(
                "SELECT 1 FROM pages WHERE slug = ? AND deleted_at IS NULL", (slug or "",)
            )
            if not found:
                raise RemoteConfigError("scope_page_missing")
            values["scope_slug"] = slug

    if "site_url" in changes:
        values["site_url"] = (changes["site_url"] or "").strip() or None
    if "format" in changes:
        values["format"] = changes["format"]
    fmt = values.get("format", current.format if current else "jw")
    if fmt == "static":
        # 靜態網站是公開在網路上的，只能放公開頁面
        if kind != "public":
            raise RemoteConfigError("static_site_needs_public_scope")
        site_url = values.get("site_url", current.site_url if current else None)
        if not site_url:
            raise RemoteConfigError("site_url_required")
        try:
            static_publish.validate_site_url(site_url)
        except static_publish.PublishError as exc:
            raise RemoteConfigError("site_url_invalid") from exc
    return values


async def _write(sql: str, params: tuple) -> int:
    db = await get_db()
    try:
        async with write_transaction(db):
            cursor = await db.execute(sql, params)
    except sqlite3.IntegrityError as exc:
        raise TargetExists() from exc
    return cursor.lastrowid


async def create_target(fields: dict) -> Target:
    values = await _validated(fields, None)
    columns = ", ".join(values)
    placeholders = ", ".join("?" for _ in values)
    target_id = await _write(
        f"INSERT INTO sync_targets ({columns}) VALUES ({placeholders})", tuple(values.values())
    )
    return await get_target(target_id)


async def update_target(target_id: int, changes: dict) -> Target:
    current = await get_target(target_id)
    values = await _validated(changes, current)
    if values:
        assignments = ", ".join(f"{column} = ?" for column in values)
        await _write(
            f"UPDATE sync_targets SET {assignments} WHERE id = ?", (*values.values(), target_id)
        )
    return await get_target(target_id)


async def delete_target(target_id: int) -> None:
    await get_target(target_id)
    db = await get_db()
    async with write_transaction(db):
        await db.execute("DELETE FROM sync_targets WHERE id = ?", (target_id,))
    _errors.pop(target_id, None)
    _failed_at.pop(target_id, None)
    _succeeded_at.pop(target_id, None)


# ── 執行 ──────────────────────────────────────────────────────────────────


def _publish(target: Target, stage: Callable[[Path], list[tuple[str, Path]]], replace_history: bool) -> str:
    """`stage(folder)` writes the files into an empty `folder` and returns (path in the repo, file) pairs."""
    repo = _repo()
    repo.ensure()
    with tempfile.TemporaryDirectory(dir=settings.DATA_DIR, prefix=".git-sync-staging-") as staging:
        entries = stage(Path(staging) / "files")
        tree = repo.write_tree(entries, Path(staging))
    return repo.publish(
        tree,
        remote=target.remote,
        branch=target.branch,
        token=target.token,
        ref=target.ref,
        message=f"JustWiki sync {_now().strftime('%Y-%m-%d %H:%M:%S UTC')}",
        replace_history=replace_history,
    )


async def _publish_static_site(target: Target, replace_history: bool) -> None:
    with tempfile.TemporaryDirectory(dir=settings.DATA_DIR, prefix=".static-site-") as tmp:
        site = Path(tmp) / "site"
        await static_publish.build_site(site, target.site_url)

        def files(_folder: Path) -> list[tuple[str, Path]]:
            return [(p.relative_to(site).as_posix(), p) for p in sorted(site.rglob("*")) if p.is_file()]

        await asyncio.to_thread(_publish, target, files, replace_history)


async def run_target(target_id: int, replace_history: bool = False) -> None:
    """立即推送一次；`replace_history` 改成 force push 一個新的根 commit，
    讓 repo 只留下目前的內容。正在執行時丟出 TargetBusy。"""
    lock = _locks.setdefault(target_id, asyncio.Lock())
    if lock.locked():
        raise TargetBusy()
    async with lock:
        target = await get_target(target_id)
        try:
            if target.format == "static":
                await _publish_static_site(target, replace_history)
            else:
                data = await sync_export.collect(await get_db(), target.scope_kind, target.scope_slug)
                await asyncio.to_thread(
                    _publish, target, lambda folder: sync_export.stage(data, folder), replace_history
                )
        except Exception as exc:
            now = _now()
            _failed_at[target_id] = now
            _errors[target_id] = {"at": now.isoformat(), "message": str(exc) or type(exc).__name__}
            logger.error(
                "Sync to %s failed: %s", clean_remote(target.remote)[0], _errors[target_id]["message"]
            )
            raise
        _errors.pop(target_id, None)
        _failed_at.pop(target_id, None)
        _succeeded_at[target_id] = (target.ref, _now())


def _last_success(target: Target, pushed: Optional[tuple[str, datetime]]) -> Optional[datetime]:
    remembered = _succeeded_at.get(target.id)
    if remembered and remembered[0] == target.ref:
        return remembered[1]
    return pushed[1] if pushed else None


async def run_due() -> list[int]:
    """推送所有已啟用、到了間隔的目標，回傳這次推送成功的目標 id。"""
    pushed_ids = []
    now = _now()
    for target in await list_targets():
        if not target.enabled:
            continue
        failed = _failed_at.get(target.id)
        if failed is not None and now - failed < auto_backup.RETRY_AFTER:
            continue
        last = _last_success(target, await asyncio.to_thread(_repo().last_commit, target.ref))
        if last and now - last < timedelta(hours=target.interval_hours):
            continue
        try:
            await run_target(target.id)
        except Exception:
            continue
        pushed_ids.append(target.id)
    return pushed_ids


async def status(target: Target) -> dict:
    db = await get_db()
    pushed = await asyncio.to_thread(_repo().last_commit, target.ref)
    last_success = _last_success(target, pushed)
    warnings = ["insecure_remote"] if is_insecure(target.remote) else []
    scope_title = None
    try:
        selection = await sync_export.select_pages(db, target.scope_kind, target.scope_slug)
    except sync_export.ScopeMissing:
        selection = sync_export.Selection([], [])
        warnings.append("scope_missing")
    if target.scope_kind == "subtree":
        rows = await db.execute_fetchall(
            "SELECT title FROM pages WHERE slug = ? AND deleted_at IS NULL", (target.scope_slug,)
        )
        scope_title = rows[0]["title"] if rows else None
    lock = _locks.get(target.id)
    return {
        "id": target.id,
        "name": target.name,
        "remote": target.remote,
        "branch": target.branch,
        "scope_kind": target.scope_kind,
        "scope_slug": target.scope_slug,
        "scope_title": scope_title,
        "interval_hours": target.interval_hours,
        "enabled": target.enabled,
        "format": target.format,
        "site_url": target.site_url,
        "token_set": bool(target.token),
        "warnings": warnings,
        "running": bool(lock and lock.locked()),
        "last_success_at": last_success.isoformat() if last_success else None,
        "last_commit": pushed[0] if pushed else None,
        "error": _errors.get(target.id),
        "exported_count": len(selection.exported),
        "skipped": selection.skipped,
    }


async def statuses() -> list[dict]:
    return [await status(target) for target in await list_targets()]


async def sync_targets_loop() -> None:
    """App lifespan 啟動的背景工作。"""
    await asyncio.sleep(auto_backup.INITIAL_DELAY_SECONDS)
    while True:
        try:
            async with request_db_context():
                pushed = await run_due()
                if pushed:
                    logger.info("Sync targets pushed: %s", pushed)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Sync target check failed")
        await asyncio.sleep(auto_backup.CHECK_INTERVAL_SECONDS)
