from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel

from app.auth import get_current_user, require_real_user
from app.database import get_db, request_db_context
from app.services import comment_events, page_comments
from app.services.acl import PageAccess, load_page_access, page_dep
from app.services.page_comments import CommentAnchor

router = APIRouter(prefix="/api/pages/{slug}/comments", tags=["comments"])


# How long a browser waits before reconnecting a dropped stream.
RECONNECT_MS = 3000


class CommentCreate(BaseModel):
    content: str
    # Reply to this thread (its first comment); replies don't nest.
    parent_id: Optional[int] = None
    anchor: Optional[CommentAnchor] = None


class CommentUpdate(BaseModel):
    content: str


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
    return await page_comments.list_comments(await get_db(), ctx.page["id"], page, per_page)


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
    return await page_comments.create_comment(
        await get_db(), ctx, body.content, body.parent_id, body.anchor
    )


@router.put("/{comment_id}")
async def update_comment(
    slug: str,
    comment_id: int,
    body: CommentUpdate,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_comments.update_comment(await get_db(), ctx, comment_id, body.content)


@router.delete("/{comment_id}", status_code=204)
async def delete_comment(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    await page_comments.delete_comment(await get_db(), ctx, comment_id)


@router.post("/{comment_id}/resolve")
async def resolve_thread(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_comments.set_thread_resolved(await get_db(), ctx, comment_id, True)


@router.delete("/{comment_id}/resolve")
async def reopen_thread(
    slug: str,
    comment_id: int,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_comments.set_thread_resolved(await get_db(), ctx, comment_id, False)
