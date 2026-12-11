"""Page comments and their threads, shared by the comments router and MCP
tools.

Raises HTTPException for validation and permission errors so the REST routes
can pass them straight through. Callers check the page permission first:
read to list, write for everything else.
"""
from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator

from app.database import fetch_one_or_404, write_transaction
from app.routers.activity import log_activity
from app.services import comment_events
from app.services.acl import PageAccess
from app.services.mention import notify_mentions

# Long enough for a paragraph; the context on each side only has to tell
# repeated phrases apart.
MAX_QUOTE_LEN = 2000
MAX_CONTEXT_LEN = 200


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


async def list_comments(db, page_id: int, page: int, per_page: int) -> dict:
    """One page of the page's comments, oldest first."""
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


async def create_comment(
    db,
    ctx: PageAccess,
    content: str,
    parent_id: int | None = None,
    anchor: CommentAnchor | None = None,
) -> dict:
    if not content.strip():
        raise HTTPException(status_code=400, detail="Comment content cannot be empty")
    user = ctx.user
    page_id = ctx.page["id"]
    page_title = ctx.page["title"]

    if parent_id is not None:
        if anchor is not None:
            raise HTTPException(status_code=400, detail="A reply quotes nothing; anchor the thread instead")
        await _thread_root(db, parent_id, page_id)

    comment_text = content.strip()
    async with write_transaction(db):
        cursor = await db.execute(
            """INSERT INTO comments
                   (page_id, user_id, content, parent_id, anchor_quote, anchor_prefix, anchor_suffix)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                page_id, user["id"], comment_text, parent_id,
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
    return await _comment_out(db, comment_id)


async def update_comment(db, ctx: PageAccess, comment_id: int, content: str) -> dict:
    user = ctx.user
    page_id = ctx.page["id"]
    row = await _own_comment(db, comment_id, page_id, user)

    old_content = row["content"]
    new_content = content.strip()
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


async def delete_comment(db, ctx: PageAccess, comment_id: int) -> None:
    page_id = ctx.page["id"]
    await _own_comment(db, comment_id, page_id, ctx.user)

    async with write_transaction(db):
        await db.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
    comment_events.publish(page_id)


async def set_thread_resolved(db, ctx: PageAccess, comment_id: int, resolved: bool) -> dict:
    """Resolve or reopen the thread that starts with ``comment_id``."""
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
