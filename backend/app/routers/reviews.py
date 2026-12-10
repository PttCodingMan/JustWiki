"""Periodic page review: configure owner/interval, verify, list what's due.

See services/page_review.py for the model. Anyone who can edit a page can
configure or verify its review — the same people who could fix it.
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.auth import require_real_user
from app.database import get_db, write_transaction
from app.services import page_review
from app.services.acl import PageAccess, page_dep, resolve_page_permission
from app.services.page_review import MAX_INTERVAL_DAYS, MIN_INTERVAL_DAYS, get_page_review

router = APIRouter(tags=["reviews"])


class ReviewSettings(BaseModel):
    owner_id: int | None = None
    interval_days: int = Field(ge=MIN_INTERVAL_DAYS, le=MAX_INTERVAL_DAYS)


async def _validate_owner(db, owner_id: int, page_id: int) -> None:
    rows = await db.execute_fetchall(
        "SELECT id, role FROM users WHERE id = ? AND deleted_at IS NULL AND is_active = 1",
        (owner_id,),
    )
    # Same message for "no such user" and "can't read the page" so the
    # endpoint can't be used to probe ACLs of other users.
    if not rows or await resolve_page_permission(db, dict(rows[0]), page_id) == "none":
        raise HTTPException(
            status_code=400, detail="Owner must be an active user who can read this page"
        )


@router.put("/api/pages/{slug}/review")
async def set_review(body: ReviewSettings, ctx: PageAccess = Depends(page_dep("write"))):
    db = await get_db()
    page = ctx.page
    if body.owner_id is not None:
        await _validate_owner(db, body.owner_id, page["id"])

    async with write_transaction(db):
        # New row: the clock starts now and counts as a verification by the
        # person who turned review on. Existing row: keep reviewed_at, but
        # clear notified_at so a changed interval gets its own reminder.
        await db.execute(
            """INSERT INTO page_reviews (page_id, owner_id, interval_days, reviewed_by)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(page_id) DO UPDATE SET
                   owner_id = excluded.owner_id,
                   interval_days = excluded.interval_days,
                   notified_at = NULL""",
            (page["id"], body.owner_id, body.interval_days, ctx.user["id"]),
        )
    return await get_page_review(db, page["id"])


@router.delete("/api/pages/{slug}/review")
async def clear_review(ctx: PageAccess = Depends(page_dep("write"))):
    db = await get_db()
    async with write_transaction(db):
        await db.execute("DELETE FROM page_reviews WHERE page_id = ?", (ctx.page["id"],))
    return {"ok": True}


@router.post("/api/pages/{slug}/review/verify")
async def verify_page(ctx: PageAccess = Depends(page_dep("write"))):
    return await page_review.verify_page(await get_db(), ctx)


@router.get("/api/reviews")
async def list_reviews(
    scope: Literal["all", "mine"] = Query("all"),
    user=Depends(require_real_user),
):
    """Pages with review enabled that the caller can read, most urgent first."""
    return {"items": await page_review.list_reviews(await get_db(), user, scope == "mine")}
