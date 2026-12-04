from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, Field, field_validator

from app.auth import get_current_user, require_real_user
from app.database import fetch_one_or_404, get_db, request_db_context, write_transaction
from app.services import comment_events
from app.services.acl import PageAccess, load_page_access, page_dep
from app.services.mention import notify_mentions
from app.routers.activity import log_activity

router = APIRouter(prefix="/api/pages/{slug}/comments", tags=["comments"])


# Long enough for a paragraph; the context on each side only has to tell
# repeated phrases apart.
MAX_QUOTE_LEN = 2000
MAX_CONTEXT_LEN = 200

# How long a browser waits before reconnecting a dropped stream.
RECONNECT_MS = 3000


class CommentAnchor(BaseModel):
    """The quoted text an inline comment is about, as the reader selected it."""

    quote: str = Field(max_length=MAX_QUOTE_LEN)
    prefix: str = Field(default="", max_length=MAX_CONTEXT_LEN)
    suffix: str = Field(default="", max_length=MAX_CONTEXT_LEN)

    @field_validator("quote")
    @classmethod
    def _quote_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("quote cannot be blank")
        return value


class CommentCreate(BaseModel):
    content: str
    # Reply to this thread (its first comment); replies don't nest.
    parent_id: Optional[int] = None
    anchor: Optional[CommentAnchor] = None


class CommentUpdate(BaseModel):
    content: str


async def _own_comment(db, comment_id: int, page_id: int, user: dict):
    """The comment row, 404 unless it exists on this page, 403 unless the
    caller wrote it (or is an admin)."""
    row = await fetch_one_or_404(
        db, "SELECT id, user_id, page_id, content FROM comments WHERE id = ?", (comment_id,),
        "Comment not found"
    )
    if row["page_id"] != page_id:
        raise HTTPException(status_code=404, detail="Comment not found on this page")
    if row["user_id"] != user["id"] and user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Not allowed")
    return row


_COMMENT_SELECT = """
    SELECT c.id, c.page_id, c.user_id, c.content, c.created_at, c.updated_at,
           c.parent_id, c.anchor_quote, c.anchor_prefix, c.anchor_suffix,
           c.resolved_at, u.username, u.display_name,
           COALESCE(NULLIF(r.display_name, ''), r.username) AS resolved_by_name
    FROM comments c
    LEFT JOIN users u ON u.id = c.user_id
    LEFT JOIN users r ON r.id = c.resolved_by
"""


def _serialize(row) -> dict:
    out = dict(row)
    quote = out.pop("anchor_quote")
    prefix = out.pop("anchor_prefix")
    suffix = out.pop("anchor_suffix")
    out["anchor"] = (
        {"quote": quote, "prefix": prefix or "", "suffix": suffix or ""} if quote else None
    )
    return out


async def _comment_out(db, comment_id: int) -> dict:
    rows = await db.execute_fetchall(f"{_COMMENT_SELECT} WHERE c.id = ?", (comment_id,))
    return _serialize(rows[0])


async def _thread_root(db, comment_id: int, page_id: int):
    """The first comment of a thread on this page; 404 if missing, 400 if it is a reply."""
    row = await fetch_one_or_404(
        db, "SELECT id, page_id, parent_id FROM comments WHERE id = ?", (comment_id,),
        "Comment not found"
    )
    if row["page_id"] != page_id:
        raise HTTPException(status_code=404, detail="Comment not found on this page")
    if row["parent_id"] is not None:
        raise HTTPException(status_code=400, detail="Replies belong to a thread; use its first comment")
    return row


@router.get("")
async def list_comments(
    slug: str,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    ctx: PageAccess = Depends(page_dep("read")),
):
    # `page_dep("read")` enforces ACL — guests with ANONYMOUS_READ on can
    # still see comments on otherwise-readable pages. Posting is handled
    # by the `write` dep on the mutating routes.
    db = await get_db()
    page_id = ctx.page["id"]

    offset = (page - 1) * per_page
    count_rows = await db.execute_fetchall(
        "SELECT COUNT(*) as cnt FROM comments WHERE page_id = ?", (page_id,)
    )
    total = count_rows[0]["cnt"]

    rows = await db.execute_fetchall(
        f"""{_COMMENT_SELECT}
           WHERE c.page_id = ?
           ORDER BY c.created_at ASC, c.id ASC
           LIMIT ? OFFSET ?""",
        (page_id, per_page, offset),
    )
    return {
        "comments": [_serialize(r) for r in rows],
        "total": total,
        "page": page,
        "per_page": per_page,
    }


async def _still_readable(request: Request, slug: str) -> bool:
    """Whether the stream's caller may still read the page.

    Checked again before each signal because a stream outlives the request
    that opened it: the session can be revoked, the page restricted or
    deleted meanwhile. The request's own DB scope is gone by now, so this
    borrows a fresh one.
    """
    async with request_db_context():
        try:
            user = await get_current_user(request)
            await load_page_access(await get_db(), user, slug, "read")
        except HTTPException:
            return False
    return True


def _signal(name: str, **fields) -> ServerSentEvent:
    # A browser's EventSource drops an event without a data line, so even a
    # bare signal carries an empty one.
    return ServerSentEvent(event=name, raw_data="", **fields)


@router.get("/events", response_class=EventSourceResponse)
async def comment_event_stream(
    slug: str,
    request: Request,
    ctx: PageAccess = Depends(page_dep("read")),
):
    with comment_events.subscribe(ctx.page["id"]) as subscription:
        # Sent once subscribed, so a list the client re-reads on "ready"
        # cannot miss a change made while it was connecting.
        yield _signal("ready", retry=RECONNECT_MS)
        while await subscription.next_change():
            if not await _still_readable(request, slug):
                return
            yield _signal("changed")


@router.post("", status_code=201)
async def create_comment(
    slug: str,
    body: CommentCreate,
    # Personal-write action — guest gets 401 before page_dep runs so an
    # ACL-restricted page returns 401, not 404.
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    if not body.content.strip():
        raise HTTPException(status_code=400, detail="Comment content cannot be empty")
    db = await get_db()
    user = ctx.user
    page_id = ctx.page["id"]
    page_title = ctx.page["title"]

    if body.parent_id is not None:
        if body.anchor is not None:
            raise HTTPException(status_code=400, detail="A reply quotes nothing; anchor the thread instead")
        await _thread_root(db, body.parent_id, page_id)
    anchor = body.anchor

    comment_text = body.content.strip()
    async with write_transaction(db):
        cursor = await db.execute(
            """INSERT INTO comments
                   (page_id, user_id, content, parent_id, anchor_quote, anchor_prefix, anchor_suffix)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                page_id, user["id"], comment_text, body.parent_id,
                anchor.quote if anchor else None,
                anchor.prefix if anchor else None,
                anchor.suffix if anchor else None,
            ),
        )
        comment_id = cursor.lastrowid
        await log_activity(
            db, user["id"], "commented", "page", page_id,
            {"title": page_title, "comment_id": comment_id},
        )

    await notify_mentions(
        db,
        content_md=comment_text,
        page_id=page_id,
        actor=user,
        comment_id=comment_id,
    )

    comment_events.publish(page_id)
    return await _comment_out(db, cursor.lastrowid)


@router.put("/{comment_id}")
async def update_comment(
    slug: str,
    comment_id: int,
    body: CommentUpdate,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    db = await get_db()
    user = ctx.user
    page_id = ctx.page["id"]
    row = await _own_comment(db, comment_id, page_id, user)

    old_content = row["content"]
    new_content = body.content.strip()
    async with write_transaction(db):
        await db.execute(
            "UPDATE comments SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (new_content, comment_id),
        )

    await notify_mentions(
        db,
        content_md=new_content,
        page_id=page_id,
        actor=user,
        comment_id=comment_id,
        old_content_md=old_content,
    )

    comment_events.publish(page_id)
    return await _comment_out(db, comment_id)


@router.delete("/{comment_id}", status_code=204)
async def delete_comment(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    db = await get_db()
    user = ctx.user
    page_id = ctx.page["id"]
    await _own_comment(db, comment_id, page_id, user)

    async with write_transaction(db):
        await db.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
    comment_events.publish(page_id)


async def _set_resolved(comment_id: int, ctx: PageAccess, resolved: bool) -> dict:
    db = await get_db()
    await _thread_root(db, comment_id, ctx.page["id"])
    async with write_transaction(db):
        if resolved:
            await db.execute(
                "UPDATE comments SET resolved_at = CURRENT_TIMESTAMP, resolved_by = ? WHERE id = ?",
                (ctx.user["id"], comment_id),
            )
        else:
            await db.execute(
                "UPDATE comments SET resolved_at = NULL, resolved_by = NULL WHERE id = ?",
                (comment_id,),
            )
    comment_events.publish(ctx.page["id"])
    return await _comment_out(db, comment_id)


@router.post("/{comment_id}/resolve")
async def resolve_thread(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await _set_resolved(comment_id, ctx, True)


@router.delete("/{comment_id}/resolve")
async def reopen_thread(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await _set_resolved(comment_id, ctx, False)
