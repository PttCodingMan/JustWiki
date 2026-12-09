"""Server-side drafts of unsaved page edits, and who is editing a page.

A draft belongs to one user and one page; every route reads and writes only
the caller's own row, so drafts never leak to other users, the page API or
MCP. Presence lives in services/page_presence.py.
"""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import require_real_user
from app.database import get_db, write_transaction
from app.guide import require_editable
from app.schemas import PageTitle
from app.services import page_presence
from app.services.acl import PageAccess, page_dep

router = APIRouter(tags=["drafts"], dependencies=[Depends(require_real_user)])

# Drafts nobody came back to (e.g. abandoned edits) are dropped.
DRAFT_MAX_AGE_DAYS = 30


class DraftIn(BaseModel):
    title: PageTitle
    content_md: str
    base_version: Optional[int] = None


async def _prune_stale(db) -> None:
    async with write_transaction(db):
        await db.execute(
            "DELETE FROM page_drafts WHERE updated_at < datetime('now', ?)",
            (f"-{DRAFT_MAX_AGE_DAYS} days",),
        )


@router.get("/api/pages/{slug}/draft")
async def get_draft(ctx: PageAccess = Depends(page_dep("write"))):
    db = await get_db()
    await _prune_stale(db)
    rows = await db.execute_fetchall(
        "SELECT title, content_md, base_version, updated_at FROM page_drafts "
        "WHERE user_id = ? AND page_id = ?",
        (ctx.user["id"], ctx.page["id"]),
    )
    if not rows:
        raise HTTPException(status_code=404, detail="No draft")
    return dict(rows[0])


@router.put("/api/pages/{slug}/draft")
async def save_draft(body: DraftIn, ctx: PageAccess = Depends(page_dep("write"))):
    require_editable(ctx.page)
    db = await get_db()
    async with write_transaction(db):
        await db.execute(
            """INSERT INTO page_drafts (user_id, page_id, title, content_md, base_version, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, page_id) DO UPDATE SET
                   title = excluded.title,
                   content_md = excluded.content_md,
                   base_version = excluded.base_version,
                   updated_at = CURRENT_TIMESTAMP""",
            (ctx.user["id"], ctx.page["id"], body.title, body.content_md, body.base_version),
        )
    return {"ok": True}


@router.delete("/api/pages/{slug}/draft")
async def delete_draft(ctx: PageAccess = Depends(page_dep("write"))):
    db = await get_db()
    async with write_transaction(db):
        await db.execute(
            "DELETE FROM page_drafts WHERE user_id = ? AND page_id = ?",
            (ctx.user["id"], ctx.page["id"]),
        )
    return {"ok": True}


async def _editors_payload(page_id: int, viewer_id: int) -> dict:
    entries = page_presence.editors(page_id, exclude_user_id=viewer_id)
    if not entries:
        return {"editors": []}
    db = await get_db()
    ids = [e.user_id for e in entries]
    rows = await db.execute_fetchall(
        f"SELECT id, username, display_name FROM users WHERE id IN ({','.join('?' * len(ids))})",
        ids,
    )
    users = {r["id"]: r for r in rows}
    return {
        "editors": [
            {
                "id": e.user_id,
                "username": users[e.user_id]["username"],
                "display_name": users[e.user_id]["display_name"] or "",
                "since": datetime.fromtimestamp(e.since, timezone.utc).isoformat(),
            }
            for e in entries
            if e.user_id in users
        ]
    }


@router.post("/api/pages/{slug}/editing")
async def heartbeat(ctx: PageAccess = Depends(page_dep("write"))):
    require_editable(ctx.page)
    page_presence.touch(ctx.page["id"], ctx.user["id"])
    return await _editors_payload(ctx.page["id"], ctx.user["id"])


@router.delete("/api/pages/{slug}/editing")
async def stop_editing(ctx: PageAccess = Depends(page_dep("write"))):
    page_presence.leave(ctx.page["id"], ctx.user["id"])
    return {"ok": True}


@router.get("/api/pages/{slug}/editors")
async def list_editors(ctx: PageAccess = Depends(page_dep("read"))):
    return await _editors_payload(ctx.page["id"], ctx.user["id"])
