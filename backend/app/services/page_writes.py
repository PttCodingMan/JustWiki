"""Page creation, updates, reverts and deletes, shared by the routers and MCP tools.

Raises HTTPException for permission, validation and conflict errors so the
REST routes can pass them straight through.
"""
import aiosqlite
from fastapi import HTTPException

from app.database import write_transaction
from app.routers.activity import log_activity
from app.schemas import PageCreate, PageMoveRequest, PageUpdate
from app.services.acl import (
    MAX_PAGE_ANCESTORS,
    PageAccess,
    count_ancestors,
    find_acl_anchor,
    has_permission,
    invalidate_readable_cache,
    require_manage_on_rescoped_pages,
    require_top_level_allowed,
    resolve_page_permission,
    subtree_height,
)

_TOO_DEEP = f"Pages can be nested at most {MAX_PAGE_ANCESTORS} levels deep"
from app.services.media_ref import parse_and_update_media_refs
from app.services.mention import notify_mentions
from app.services.notifications import (
    notify_page_created,
    notify_page_deleted,
    notify_page_updated,
)
from app.services.blog import to_db_time
from app.services.page_queries import fetch_page_version
from app.services.page_slug import new_page_slug
from app.services.page_trash import list_live_descendants
from app.services.search import rebuild_search_index, remove_from_search_index
from app.services.wikilink import parse_and_update_backlinks


async def save_version(db, page_id: int, title: str, content_md: str, user_id: int):
    """Save the current page state as a new version. Call before updating."""
    # Atomic version numbering via INSERT...SELECT to prevent race conditions
    cursor = await db.execute(
        """INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num)
           SELECT ?, ?, ?, ?, COALESCE(MAX(version_num), 0) + 1
           FROM page_versions WHERE page_id = ?""",
        (page_id, title, content_md, user_id, page_id),
    )
    row = await db.execute_fetchall(
        "SELECT version_num FROM page_versions WHERE id = ?", (cursor.lastrowid,)
    )
    return row[0]["version_num"]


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


async def check_new_parent(db, user: dict, page_id: int, parent_id: int | None) -> None:
    """Validate re-parenting `page_id` under `parent_id` (None = top level).

    Shared by `PUT /pages/{slug}` and `PATCH /pages/{slug}/move` so neither
    can skip a check the other enforces. Call inside the write transaction
    that moves the page, so a concurrent move or ACL change can't slip in
    between the check and the move:

    * The destination must exist, be live and be writable by the caller —
      otherwise a read-only member could plant pages inside a restricted
      space. A parent the caller can't even read is reported exactly like a
      missing one so page ids can't be probed.
    * If the move changes which ACL the page inherits (it has no rules of
      its own and the old and new parents sit under different anchors), it
      changes who can see the page and its subtree, so it needs `manage` on
      every page it re-scopes — plain write must not be able to pull a page
      out of a restricted space or hide someone else's page in a private one,
      and neither may manage on the moved page alone carry along other
      people's pages beneath it.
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

    current_anchor = await find_acl_anchor(db, page_id)
    if current_anchor == page_id:
        return  # the page carries its own rules; they move with it
    if current_anchor != await find_acl_anchor(db, parent_id):
        await require_manage_on_rescoped_pages(db, user, page_id, "Moving this page")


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
    if body.is_blog and not await _would_manage_new_page(db, user, body.parent_id):
        raise HTTPException(
            status_code=403,
            detail="Only someone with manage permission here can create a blog",
        )
    published_at = to_db_time(body.published_at) if body.published_at else None

    async with write_transaction(db):
        page_id = None
        slug = None
        for _attempt in range(5):
            candidate = new_page_slug()
            try:
                cursor = await db.execute(
                    """INSERT INTO pages
                           (slug, title, content_md, parent_id, sort_order, version, created_by, is_public,
                            is_blog, published_at)
                       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)""",
                    (candidate, body.title, content, body.parent_id, body.sort_order, user["id"],
                     1 if body.is_public else 0, 1 if body.is_blog else 0, published_at),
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

    parent_changed = "parent_id" in body.model_fields_set and parent_id != current["parent_id"]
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
    current_is_blog = bool(current.get("is_blog", 0))
    is_blog = body.is_blog if body.is_blog is not None else current_is_blog
    # 部落格決定子頁面怎麼呈現給所有讀者，和公開分享一樣是管理層級的決定
    if bool(is_blog) != current_is_blog and not has_permission(ctx.permission, "manage"):
        raise HTTPException(
            status_code=403,
            detail="Only the page owner or someone with manage permission can turn a page into a blog",
        )
    published_at = current.get("published_at")
    if "published_at" in body.model_fields_set:
        published_at = to_db_time(body.published_at) if body.published_at else None

    # is_public changes do NOT bump version (metadata, not content)
    new_version = current["version"] + 1 if (content_changed or title_changed) else current["version"]

    versioned_edit = content_changed or title_changed
    async with write_transaction(db):
        if parent_changed:
            await check_new_parent(db, user, current["id"], parent_id)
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
            1 if is_blog else 0, published_at, new_version, slug,
        ]
        if versioned_edit:
            where_sql = "WHERE slug = ? AND version = ?"
            params.append(current["version"])
        cursor = await db.execute(
            f"""UPDATE pages SET title = ?, content_md = ?, parent_id = ?, sort_order = ?,
               is_public = ?, is_blog = ?, published_at = ?, version = ?,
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
    if parent_changed:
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
    parent_changed = "parent_id" in body.model_fields_set and body.parent_id != ctx.page["parent_id"]
    if "parent_id" in body.model_fields_set:
        updates.append("parent_id = ?")
        params.append(body.parent_id)
    if "sort_order" in body.model_fields_set:
        updates.append("sort_order = ?")
        params.append(body.sort_order)

    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update")

    params.append(page_id)
    async with write_transaction(db):
        if parent_changed:
            await check_new_parent(db, user, page_id, body.parent_id)
        await db.execute(f"UPDATE pages SET {', '.join(updates)} WHERE id = ?", params)
    if "parent_id" in body.model_fields_set:
        invalidate_readable_cache()  # parent change alters inherited ACL


async def revert_page(db, ctx: PageAccess, num: int, base_version: int | None) -> dict:
    """Make saved version ``num`` the page's content again, as a new version.

    ``ctx`` comes from a write check; ``base_version`` is the version the
    caller last saw, as for an update.
    """
    user = ctx.user
    current = ctx.page
    slug = current["slug"]

    # Optimistic lock — same contract as PUT /pages/{slug}. Reverting always
    # changes content, so the client MUST pin to a known base_version (no
    # silent fallback, matching update_page). If someone else edited the page
    # between the user opening the versions list and clicking revert, we 409
    # instead of clobbering.
    if base_version is None:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "base_version_required",
                "message": "base_version is required to revert.",
                "current_version": current["version"],
            },
        )

    version = await fetch_page_version(db, current["id"], num)

    old_content = current["content_md"]
    async with write_transaction(db):
        # Save current state as a new version before reverting
        await save_version(db, current["id"], current["title"], current["content_md"], user["id"])

        # Revert with an ATOMIC optimistic lock: guard the write with
        # `AND version = base_version` so the check and the write are a single
        # statement. A concurrent writer that already bumped the version makes
        # this match 0 rows → 409, closing the TOCTOU the pre-read check had.
        new_version = current["version"] + 1
        cursor = await db.execute(
            """UPDATE pages SET title = ?, content_md = ?, version = ?,
               updated_at = CURRENT_TIMESTAMP WHERE slug = ? AND version = ?""",
            (version["title"], version["content_md"], new_version, slug, base_version),
        )
        if cursor.rowcount == 0:
            latest = await db.execute_fetchall(
                "SELECT version FROM pages WHERE slug = ?", (slug,)
            )
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "conflict",
                    "message": "This page was modified by someone else. Reload the versions list and try again.",
                    "current_version": latest[0]["version"] if latest else None,
                    "your_version": base_version,
                },
            )
        await rebuild_search_index(db, current["id"], version["title"], version["content_md"])
        await parse_and_update_backlinks(db, current["id"], version["content_md"])
        await parse_and_update_media_refs(db, current["id"], version["content_md"], author=user)
        await log_activity(
            db, user["id"], "reverted", "page", current["id"],
            {"title": version["title"], "slug": slug, "to_version": num},
        )

    rows = await db.execute_fetchall("SELECT * FROM pages WHERE slug = ?", (slug,))
    updated = dict(rows[0])

    # A revert changes content like any edit, so watchers and @mentions in the
    # reverted-to content must be notified (previously skipped).
    await notify_page_updated(
        db, updated, user, {"title_changed": True, "content_changed": True}
    )
    await notify_mentions(
        db,
        content_md=version["content_md"],
        page_id=current["id"],
        actor=user,
        old_content_md=old_content,
    )

    return updated


async def delete_page(db, ctx: PageAccess) -> None:
    """Soft-delete the page in ``ctx`` (from a write check) and its whole
    subtree. They go to the trash as one item, which restores or purges
    together.

    Hard-deleting (purging) happens via DELETE /api/trash/{slug}, admin only.
    """
    user = ctx.user
    page_id = ctx.page["id"]
    page_title = ctx.page["title"]
    slug = ctx.page["slug"]

    # Only admin or page creator can delete (the ACL write check above is
    # necessary but not sufficient — content-collab editors with write don't
    # automatically inherit deletion rights).
    if user["role"] != "admin" and ctx.page["created_by"] != user["id"]:
        raise HTTPException(status_code=403, detail="Only the page creator or an admin can delete this page")

    descendants = await list_live_descendants(db, page_id)
    if user["role"] != "admin":
        for page in descendants:
            perm = await resolve_page_permission(db, user, page["id"])
            if page["created_by"] != user["id"] or not has_permission(perm, "write"):
                raise HTTPException(
                    status_code=403,
                    detail="This page has subpages you cannot delete",
                )

    async with write_transaction(db):
        # Soft delete: mark as deleted but keep the rows, versions, and backlinks intact.
        await db.execute(
            "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP, deleted_with_id = NULL WHERE id = ?",
            (page_id,),
        )
        # Remove from search index so deleted pages don't appear in search
        await remove_from_search_index(db, page_id)
        for page in descendants:
            await db.execute(
                "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP, deleted_with_id = ? WHERE id = ?",
                (page_id, page["id"]),
            )
            await remove_from_search_index(db, page["id"])
        # A draft for a page in the trash could never be opened again.
        deleted_ids = [page_id, *(page["id"] for page in descendants)]
        await db.execute(
            f"DELETE FROM page_drafts WHERE page_id IN ({','.join('?' * len(deleted_ids))})",
            deleted_ids,
        )
        # Log activity
        await log_activity(db, user["id"], "deleted", "page", page_id, {"title": page_title, "slug": slug})

    invalidate_readable_cache()

    # Fire notification
    await notify_page_deleted(db, {"id": page_id, "title": page_title, "slug": slug}, user)
