"""Page creation and updates, shared by the pages router and MCP tools.

Raises HTTPException for permission, validation and conflict errors so the
REST routes can pass them straight through.
"""
import aiosqlite
from fastapi import HTTPException

from app.database import write_transaction
from app.guide import require_editable
from app.routers.activity import log_activity
from app.routers.versions import save_version
from app.schemas import PageCreate, PageMoveRequest, PageUpdate
from app.services.acl import (
    MAX_PAGE_ANCESTORS,
    PageAccess,
    count_ancestors,
    find_acl_anchor,
    has_permission,
    invalidate_readable_cache,
    require_top_level_allowed,
    resolve_page_permission,
    subtree_height,
)

_TOO_DEEP = f"Pages can be nested at most {MAX_PAGE_ANCESTORS} levels deep"
from app.services.media_ref import parse_and_update_media_refs
from app.services.mention import notify_mentions
from app.services.notifications import (
    notify_page_created,
    notify_page_updated,
)
from app.services.page_slug import new_page_slug
from app.services.search import rebuild_search_index
from app.services.wikilink import parse_and_update_backlinks


async def would_create_parent_cycle(db, page_id: int, new_parent_id: int | None) -> bool:
    """True if setting page_id's parent to new_parent_id would create a cycle
    in the parent chain. A page pointing at itself also counts as a cycle.
    """
    if new_parent_id is None:
        return False
    if new_parent_id == page_id:
        return True
    # Recursive CTE walks the ancestor chain upward from new_parent_id in a
    # single round-trip. depth cap defends against pre-existing cycles in
    # corrupt data (without it the CTE would loop forever).
    rows = await db.execute_fetchall(
        """WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
               WHERE c.parent_id IS NOT NULL AND c.depth < 100
           )
           SELECT 1 FROM chain WHERE id = ? LIMIT 1""",
        (new_parent_id, page_id),
    )
    return bool(rows)


async def check_new_parent(
    db, user: dict, page_id: int, page_perm: str, parent_id: int | None
) -> None:
    """Validate re-parenting `page_id` under `parent_id` (None = top level).

    Shared by `PUT /pages/{slug}` and `PATCH /pages/{slug}/move` so neither
    can skip a check the other enforces:

    * The destination must exist, be live and be writable by the caller —
      otherwise a read-only member could plant pages inside a restricted
      space. A parent the caller can't even read is reported exactly like a
      missing one so page ids can't be probed.
    * If the move changes which ACL the page inherits (it has no rules of
      its own and the old and new parents sit under different anchors), it
      changes who can see the page and its subtree, so it needs `manage` on
      the page — plain write must not be able to pull a page out of a
      restricted space or hide someone else's page in a private one.
    """
    if parent_id is None:
        require_top_level_allowed(user)
    else:
        # Reject a nonexistent/soft-deleted destination up front. Without
        # this, resolve_page_permission on an unknown id returns the
        # open-default and the UPDATE then trips the FK as an opaque 500,
        # or nests the page under a trashed parent.
        parent_rows = await db.execute_fetchall(
            "SELECT id FROM pages WHERE id = ? AND deleted_at IS NULL",
            (parent_id,),
        )
        dst_perm = await resolve_page_permission(db, user, parent_id) if parent_rows else "none"
        if dst_perm == "none":
            raise HTTPException(status_code=400, detail="Parent page not found")
        if await would_create_parent_cycle(db, page_id, parent_id):
            raise HTTPException(
                status_code=400,
                detail="Cannot set parent: would create a cycle in the page tree",
            )
        if await count_ancestors(db, parent_id) + 1 + await subtree_height(db, page_id) > MAX_PAGE_ANCESTORS:
            raise HTTPException(status_code=400, detail=_TOO_DEEP)
        if not has_permission(dst_perm, "write"):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to move pages under this parent",
            )

    if has_permission(page_perm, "manage"):
        return
    current_anchor = await find_acl_anchor(db, page_id)
    if current_anchor == page_id:
        return  # the page carries its own rules; they move with it
    if current_anchor != await find_acl_anchor(db, parent_id):
        raise HTTPException(
            status_code=403,
            detail="Moving this page would change who can access it; "
                   "that needs manage permission on the page",
        )


async def _would_manage_new_page(db, user: dict, parent_id: int | None) -> bool:
    """Whether ``user`` will hold manage on a page they create under
    ``parent_id`` — decided before the row exists, the way
    `resolve_page_permission` will see it afterwards: outside any restricted
    space the creator owns the page; inside one only an explicit manage
    grant on the anchor counts, which is what the parent resolves to."""
    if user.get("role") == "admin":
        return True
    if await find_acl_anchor(db, parent_id) is None:
        return user.get("role") != "viewer"
    return has_permission(await resolve_page_permission(db, user, parent_id), "manage")


async def create_page(db, user: dict, body: PageCreate) -> dict:
    """Create a page as ``user``; enforces the viewer cap and parent ACL."""
    if user.get("role") == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot create pages")

    content = body.content_md
    if body.template_id:
        tmpl = await db.execute_fetchall(
            "SELECT content_md FROM templates WHERE id = ?", (body.template_id,)
        )
        if tmpl:
            content = tmpl[0]["content_md"]

    if body.parent_id is None:
        require_top_level_allowed(user)
    else:
        parent_rows = await db.execute_fetchall(
            "SELECT id FROM pages WHERE id = ? AND deleted_at IS NULL",
            (body.parent_id,),
        )
        if not parent_rows:
            raise HTTPException(status_code=400, detail="Parent page not found")
        if await count_ancestors(db, body.parent_id) + 1 > MAX_PAGE_ANCESTORS:
            raise HTTPException(status_code=400, detail=_TOO_DEEP)
        # Require write permission on the parent to nest under it.
        parent_perm = await resolve_page_permission(db, user, body.parent_id)
        if not has_permission(parent_perm, "write"):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to create pages under this parent",
            )

    if body.is_public and not await _would_manage_new_page(db, user, body.parent_id):
        raise HTTPException(
            status_code=403,
            detail="Only someone with manage permission here can create a public page",
        )

    async with write_transaction(db):
        page_id = None
        slug = None
        for _attempt in range(5):
            candidate = new_page_slug()
            try:
                cursor = await db.execute(
                    """INSERT INTO pages
                           (slug, title, content_md, parent_id, sort_order, version, created_by, is_public)
                       VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
                    (candidate, body.title, content, body.parent_id, body.sort_order, user["id"],
                     1 if body.is_public else 0),
                )
                slug = candidate
                page_id = cursor.lastrowid
                break
            except aiosqlite.IntegrityError:
                continue
        if page_id is None:
            raise HTTPException(status_code=409, detail="Could not allocate a unique slug; please retry")

        # Update search index
        await rebuild_search_index(db, page_id, body.title, content)
        # Parse wikilinks → update backlinks
        await parse_and_update_backlinks(db, page_id, content)
        # Parse media URLs → update media_references
        await parse_and_update_media_refs(db, page_id, content, author=user)
        # Log activity
        await log_activity(db, user["id"], "created", "page", page_id, {"title": body.title, "slug": slug})
        if body.is_public:
            await log_activity(db, user["id"], "made_public", "page", page_id, {"title": body.title, "slug": slug})
    invalidate_readable_cache()

    rows = await db.execute_fetchall("SELECT * FROM pages WHERE id = ?", (page_id,))
    new_page = dict(rows[0])

    # Fire notification
    await notify_page_created(db, new_page, user)
    await notify_mentions(db, content_md=content, page_id=page_id, actor=user)

    return new_page


async def update_page(db, ctx: PageAccess, body: PageUpdate) -> dict:
    """Apply ``body`` to the page in ``ctx``.

    ``ctx`` must come from `page_dep("write")` / `load_page_access(..., "write")`,
    which already rejected missing pages, guests, viewers and read-only ACL
    grants. This enforces what is specific to updates (optimistic lock,
    cycle check, etc.).
    """
    user = ctx.user
    current = ctx.page
    slug = current["slug"]

    content_changed = body.content_md is not None and body.content_md != current["content_md"]
    title_changed = body.title is not None and body.title != current["title"]
    if content_changed or title_changed:
        require_editable(current)

    # Optimistic lock. Required whenever the payload includes a content_md or
    # title change — those are the only edits that bump the version counter
    # and therefore the only ones that can silently clobber someone else's
    # work. Metadata-only edits (is_public toggle, parent/sort moves) don't
    # need it: they don't race against an open editor.
    touches_content = body.content_md is not None or body.title is not None
    if touches_content:
        if body.base_version is None:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "base_version_required",
                    "message": "base_version is required on content or title edits.",
                    "current_version": current["version"],
                },
            )
        if body.base_version != current["version"]:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "conflict",
                    "message": "This page was modified by someone else. Reload to see the latest version.",
                    "current_version": current["version"],
                    "your_version": body.base_version,
                },
            )

    title = body.title if body.title is not None else current["title"]
    content = body.content_md if body.content_md is not None else current["content_md"]
    parent_id = body.parent_id if "parent_id" in body.model_fields_set else current["parent_id"]
    sort_order = body.sort_order if body.sort_order is not None else current["sort_order"]

    if "parent_id" in body.model_fields_set and parent_id != current["parent_id"]:
        await check_new_parent(db, user, current["id"], ctx.permission, parent_id)
    current_is_public = bool(current.get("is_public", 0))
    is_public = body.is_public if body.is_public is not None else current_is_public
    # Publishing bypasses the ACL for anonymous internet readers, so it is a
    # visibility decision (manage), not an edit (write).
    if bool(is_public) != current_is_public and not has_permission(ctx.permission, "manage"):
        raise HTTPException(
            status_code=403,
            detail="Only the page owner or someone with manage permission can change public sharing",
        )
    public_changed = body.is_public is not None and bool(body.is_public) != current_is_public

    # is_public changes do NOT bump version (metadata, not content)
    new_version = current["version"] + 1 if (content_changed or title_changed) else current["version"]

    versioned_edit = content_changed or title_changed
    async with write_transaction(db):
        # Save current state as a version before updating (only if content/title actually changed).
        # Publicity toggles are metadata, not content, so they don't create a version.
        if versioned_edit:
            await save_version(db, current["id"], current["title"], current["content_md"], user["id"])

        # Atomic optimistic lock: for a versioned edit, guard the write with
        # `AND version = base_version` so the version check and the write are
        # a single statement. `current["version"]` equals the base_version we
        # validated above; if a concurrent writer bumped the row in between,
        # this matches 0 rows and we 409 instead of silently clobbering. The
        # pre-write comparison alone was a TOCTOU (read on a reader connection,
        # write on the writer) that could lose a concurrent save.
        where_sql = "WHERE slug = ?"
        params = [
            title, content, parent_id, sort_order, 1 if is_public else 0,
            new_version, slug,
        ]
        if versioned_edit:
            where_sql = "WHERE slug = ? AND version = ?"
            params.append(current["version"])
        cursor = await db.execute(
            f"""UPDATE pages SET title = ?, content_md = ?, parent_id = ?, sort_order = ?,
               is_public = ?, version = ?,
               updated_at = CURRENT_TIMESTAMP {where_sql}""",
            params,
        )
        if versioned_edit and cursor.rowcount == 0:
            latest = await db.execute_fetchall(
                "SELECT version FROM pages WHERE slug = ?", (slug,)
            )
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "conflict",
                    "message": "This page was modified by someone else. Reload to see the latest version.",
                    "current_version": latest[0]["version"] if latest else None,
                    "your_version": body.base_version,
                },
            )

        # Update search index
        await rebuild_search_index(db, current["id"], title, content)
        # Parse wikilinks → update backlinks
        await parse_and_update_backlinks(db, current["id"], content)
        # Parse media URLs → update media_references
        await parse_and_update_media_refs(db, current["id"], content, author=user)
        # Log activity
        if content_changed or title_changed:
            await log_activity(db, user["id"], "updated", "page", current["id"], {"title": title, "slug": slug})
        if public_changed:
            action = "made_public" if is_public else "made_private"
            await log_activity(db, user["id"], action, "page", current["id"], {"title": title, "slug": slug})
    if "parent_id" in body.model_fields_set and parent_id != current["parent_id"]:
        invalidate_readable_cache()  # parent change alters inherited ACL

    rows = await db.execute_fetchall("SELECT * FROM pages WHERE slug = ?", (slug,))
    updated = dict(rows[0])

    # Fire notifications if content/title actually changed
    if content_changed or title_changed:
        await notify_page_updated(db, updated, user, {"title_changed": title_changed, "content_changed": content_changed})
    if content_changed:
        await notify_mentions(
            db,
            content_md=content,
            page_id=current["id"],
            actor=user,
            old_content_md=current["content_md"],
        )

    return updated


async def move_page(db, ctx: PageAccess, body: PageMoveRequest) -> None:
    """Re-parent and/or re-order the page in ``ctx`` (from a write check).

    Only the fields set on ``body`` change; ``parent_id`` set to None moves
    the page to the top level.
    """
    user = ctx.user
    page_id = ctx.page["id"]

    updates = []
    params = []
    if "parent_id" in body.model_fields_set:
        if body.parent_id != ctx.page["parent_id"]:
            await check_new_parent(db, user, page_id, ctx.permission, body.parent_id)
        updates.append("parent_id = ?")
        params.append(body.parent_id)
    if "sort_order" in body.model_fields_set:
        updates.append("sort_order = ?")
        params.append(body.sort_order)

    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update")

    params.append(page_id)
    async with write_transaction(db):
        await db.execute(f"UPDATE pages SET {', '.join(updates)} WHERE id = ?", params)
    if "parent_id" in body.model_fields_set:
        invalidate_readable_cache()  # parent change alters inherited ACL
