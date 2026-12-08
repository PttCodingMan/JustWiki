"""Trash endpoints: list, restore, purge soft-deleted pages.

The hard-delete path (`DELETE /api/pages/{slug}`) soft-deletes pages by setting
`deleted_at`. From here, the creator or an admin can restore them, or an admin
can purge them forever.

A page deleted with its subtree is one trash item: its descendants carry
`deleted_with_id` pointing at it, are left out of the list, and are restored
or purged along with it, never on their own.
"""
from fastapi import APIRouter, Depends, HTTPException

from app.auth import get_current_user, require_admin
from app.database import fetch_one_or_404, get_db, write_transaction
from app.routers.activity import log_activity
from app.services.acl import (
    build_id_clause,
    has_permission,
    invalidate_readable_cache,
    resolve_page_permission,
)
from app.services.search import rebuild_search_index
from app.services.wikilink import parse_and_update_backlinks

router = APIRouter(prefix="/api/trash", tags=["trash"])


def _refuse_tree_member(page: dict) -> None:
    if page["deleted_with_id"] is not None:
        raise HTTPException(
            status_code=409,
            detail="This page was deleted along with a parent page; restore or purge that page instead",
        )


@router.get("")
async def list_trash(user=Depends(get_current_user)):
    """List soft-deleted pages. Non-admins only see pages they created."""
    if user.get("role") == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot view the trash")
    db = await get_db()
    base_sql = """
        SELECT p.id, p.slug, p.title, p.content_md,
               p.parent_id, p.version,
               p.view_count, p.created_by, p.deleted_at, p.updated_at,
               (SELECT COUNT(*) FROM pages d WHERE d.deleted_with_id = p.id) AS descendant_count,
               u.username AS author_username,
               CASE WHEN u.display_name IS NOT NULL AND u.display_name != ''
                    THEN u.display_name ELSE u.username END AS author_name
        FROM pages p
        LEFT JOIN users u ON u.id = p.created_by
        WHERE p.deleted_at IS NOT NULL AND p.deleted_with_id IS NULL
    """
    if user["role"] == "admin":
        rows = await db.execute_fetchall(base_sql + " ORDER BY p.deleted_at DESC")
    else:
        rows = await db.execute_fetchall(
            base_sql + " AND p.created_by = ? ORDER BY p.deleted_at DESC",
            (user["id"],),
        )
        # Being the creator is no read grant: the page may have been
        # restricted away from them before it was trashed.
        rows = [r for r in rows if has_permission(await resolve_page_permission(db, user, r["id"]), "read")]
    return {"items": [dict(r) for r in rows]}


@router.post("/{slug}/restore")
async def restore_page(slug: str, user=Depends(get_current_user)):
    """Restore a soft-deleted page. Admin or the original creator only."""
    if user.get("role") == "viewer":
        raise HTTPException(status_code=403, detail="Viewers cannot restore pages")
    db = await get_db()
    row = await fetch_one_or_404(
        db,
        """SELECT id, slug, title, content_md, parent_id, sort_order,
                  version, view_count, is_public, created_by, deleted_at,
                  deleted_with_id, created_at, updated_at
           FROM pages WHERE slug = ? AND deleted_at IS NOT NULL""",
        (slug,),
        "Page not found in trash",
    )

    page = dict(row)
    _refuse_tree_member(page)
    if user["role"] != "admin" and page["created_by"] != user["id"]:
        raise HTTPException(
            status_code=403,
            detail="Only the page creator or an admin can restore this page",
        )
    # Even if the user is the creator, verify they still have write
    # access via ACL (a parent's permissions may have changed while the
    # page was in the trash). Admin bypass is inside resolve_page_permission.
    if user["role"] != "admin":
        perm = await resolve_page_permission(db, user, page["id"])
        if not has_permission(perm, "write"):
            raise HTTPException(
                status_code=403,
                detail="You do not have write permission to restore this page",
            )

    # If the slug has been taken by a new page while this one was in the trash,
    # refuse to restore — caller must purge or the new page must be renamed.
    # (Currently the slug stays on the deleted row so there's nothing to collide
    # with; this check is defensive.)
    clash = await db.execute_fetchall(
        "SELECT id FROM pages WHERE slug = ? AND deleted_at IS NULL AND id != ?",
        (slug, page["id"]),
    )
    if clash:
        raise HTTPException(
            status_code=409,
            detail="Another page now uses this slug. Rename it first.",
        )

    tree = await db.execute_fetchall(
        "SELECT id, title, content_md FROM pages WHERE id = ? OR deleted_with_id = ?",
        (page["id"], page["id"]),
    )
    async with write_transaction(db):
        await db.execute(
            "UPDATE pages SET deleted_at = NULL, deleted_with_id = NULL "
            "WHERE id = ? OR deleted_with_id = ?",
            (page["id"], page["id"]),
        )
        # Re-add to search index and regenerate outgoing backlinks — they were not
        # deleted from the backlinks table on soft-delete, but any links to pages
        # that moved/were renamed while this one was in the trash would be stale.
        for restored in tree:
            await rebuild_search_index(db, restored["id"], restored["title"], restored["content_md"])
            await parse_and_update_backlinks(db, restored["id"], restored["content_md"])
        await log_activity(
            db, user["id"], "restored", "page", page["id"],
            {"title": page["title"], "slug": slug},
        )
    invalidate_readable_cache()

    # Return the fully re-hydrated page. Explicit column list so any future
    # `pages` column (e.g. an `internal_notes`) doesn't silently leak here.
    rows = await db.execute_fetchall(
        """SELECT id, slug, title, content_md, parent_id, sort_order,
                  version, view_count, is_public, created_by,
                  created_at, updated_at
           FROM pages WHERE id = ?""",
        (page["id"],),
    )
    return dict(rows[0])


@router.delete("/{slug}", status_code=204)
async def purge_page(slug: str, user=Depends(require_admin)):
    """Permanently delete a trashed page. Admin only."""
    db = await get_db()
    row = await fetch_one_or_404(
        db,
        "SELECT id, title, deleted_with_id FROM pages WHERE slug = ? AND deleted_at IS NOT NULL",
        (slug,), "Page not found in trash"
    )
    _refuse_tree_member(dict(row))

    page_id = row["id"]
    page_title = row["title"]
    tree_ids = [
        r["id"] for r in await db.execute_fetchall(
            "SELECT id FROM pages WHERE id = ? OR deleted_with_id = ?", (page_id, page_id)
        )
    ]

    # Explicitly remove from search index (in case it was re-added)
    from app.services.search import remove_from_search_index
    async with write_transaction(db):
        for tree_id in tree_ids:
            await remove_from_search_index(db, tree_id)
            await db.execute("DELETE FROM pages WHERE id = ?", (tree_id,))
        # 根頁面沒了，限定在它底下的 token 也不能再用；留著列才查得到稽核紀錄
        root_clause, root_params = build_id_clause(tree_ids, "root_page_id")
        await db.execute(
            "UPDATE api_tokens SET revoked_at = CURRENT_TIMESTAMP "
            f"WHERE revoked_at IS NULL AND {root_clause}",
            root_params,
        )
        await log_activity(
            db, user["id"], "purged", "page", page_id,
            {"title": page_title, "slug": slug},
        )
    invalidate_readable_cache()
