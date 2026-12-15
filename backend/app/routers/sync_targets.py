from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.services import auto_backup, sync_targets
from app.services.git_remote import RemoteConfigError

router = APIRouter(prefix="/api/sync-targets", tags=["sync-targets"])

MIN_HOURS, MAX_HOURS = auto_backup.INTERVAL_HOURS_RANGE


class SyncTargetCreate(BaseModel):
    name: str = Field(max_length=100)
    remote: str = Field(max_length=2048)
    branch: str = Field(default="main", max_length=255)
    # 只能寫入，不會回傳
    token: Optional[str] = Field(default=None, max_length=4096)
    scope_kind: Literal["subtree", "public"]
    scope_slug: Optional[str] = Field(default=None, max_length=64)
    interval_hours: int = Field(default=24, ge=MIN_HOURS, le=MAX_HOURS)
    enabled: bool = False
    format: Literal["jw", "static"] = "jw"
    site_url: Optional[str] = Field(default=None, max_length=2048)


class SyncTargetUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    remote: Optional[str] = Field(default=None, max_length=2048)
    branch: Optional[str] = Field(default=None, max_length=255)
    # 省略代表沿用，空字串代表清除
    token: Optional[str] = Field(default=None, max_length=4096)
    scope_kind: Optional[Literal["subtree", "public"]] = None
    scope_slug: Optional[str] = Field(default=None, max_length=64)
    interval_hours: Optional[int] = Field(default=None, ge=MIN_HOURS, le=MAX_HOURS)
    enabled: Optional[bool] = None
    format: Optional[Literal["jw", "static"]] = None
    # 省略代表沿用，空字串代表清除
    site_url: Optional[str] = Field(default=None, max_length=2048)


def _error(status: int, code: str, message: str = "") -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


async def _save(write) -> dict:
    try:
        target = await write()
    except sync_targets.TargetNotFound:
        raise HTTPException(status_code=404, detail="Sync target not found")
    except RemoteConfigError as exc:
        raise _error(400, exc.code)
    except sync_targets.TargetExists:
        raise _error(409, "target_exists")
    return await sync_targets.status(target)


@router.get("")
async def list_sync_targets(user=Depends(require_admin)):
    return await sync_targets.statuses()


@router.post("", status_code=201)
async def create_sync_target(body: SyncTargetCreate, user=Depends(require_admin)):
    return await _save(lambda: sync_targets.create_target(body.model_dump(exclude_none=True)))


@router.put("/{target_id}")
async def update_sync_target(target_id: int, body: SyncTargetUpdate, user=Depends(require_admin)):
    return await _save(lambda: sync_targets.update_target(target_id, body.model_dump(exclude_none=True)))


@router.delete("/{target_id}", status_code=204)
async def delete_sync_target(target_id: int, user=Depends(require_admin)):
    try:
        await sync_targets.delete_target(target_id)
    except sync_targets.TargetNotFound:
        raise HTTPException(status_code=404, detail="Sync target not found")
    return Response(status_code=204)


async def _run(target_id: int, replace_history: bool) -> dict:
    try:
        await sync_targets.run_target(target_id, replace_history=replace_history)
    except sync_targets.TargetNotFound:
        raise HTTPException(status_code=404, detail="Sync target not found")
    except sync_targets.TargetBusy:
        raise _error(409, "target_running")
    except Exception as exc:
        raise _error(500, "sync_failed", str(exc) or type(exc).__name__)
    return await sync_targets.status(await sync_targets.get_target(target_id))


@router.post("/{target_id}/run")
async def run_sync_target(target_id: int, user=Depends(require_admin)):
    return await _run(target_id, replace_history=False)


@router.post("/{target_id}/rebuild")
async def rebuild_sync_target(target_id: int, user=Depends(require_admin)):
    """force push 一個新的根 commit，之前匯出過的內容從 repo 歷史裡消失。"""
    return await _run(target_id, replace_history=True)
