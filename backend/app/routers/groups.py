"""Group CRUD + membership management.

Group creation and membership edits are admin-only. Listing is open to
any authenticated user because the AclManager picker needs to show all
available groups to pick from.

Deleting a group cascades into `group_members` via the schema's ON
DELETE CASCADE and also explicitly clears any `page_acl` rows that
referenced the group, so deleted groups don't leave behind ghost grants.
"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import require_admin, require_real_user
from app.database import fetch_one_or_404, get_db, write_transaction
from app.routers.activity import log_activity
from app.services.acl import invalidate_readable_cache

router = APIRouter(prefix="/api/groups", tags=["groups"])


class GroupCreate(BaseModel):
    name: str
    description: str = ""


class GroupMemberAdd(BaseModel):
    user_id: int


async def _get_group(db, group_id: int, columns: str = "id"):
    return await fetch_one_or_404(
        db, f"SELECT {columns} FROM groups WHERE id = ?", (group_id,), "Group not found"
    )


@router.get("")
async def list_groups(user=Depends(require_real_user)):
    # Open to any authenticated user (the AclManager picker needs it), but
    # never to the synthetic guest — group names are org-chart intel.
    db = await get_db()
    rows = await db.execute_fetchall(
        """SELECT g.id, g.name, g.description, g.created_at, g.created_by,
                  (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS member_count
           FROM groups g
           ORDER BY g.name"""
    )
    return [dict(r) for r in rows]


@router.post("", status_code=201)
async def create_group(body: GroupCreate, user=Depends(require_admin)):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Group name cannot be empty")
    db = await get_db()
    existing = await db.execute_fetchall(
        "SELECT id FROM groups WHERE name = ?", (name,)
    )
    if existing:
        raise HTTPException(status_code=409, detail="Group name already exists")
    async with write_transaction(db):
        cursor = await db.execute(
            "INSERT INTO groups (name, description, created_by) VALUES (?, ?, ?)",
            (name, body.description, user["id"]),
        )
        group_id = cursor.lastrowid
        await log_activity(
            db, user["id"], "created", "group", group_id,
            {"name": name},
        )
    return {
        "id": group_id,
        "name": name,
        "description": body.description,
        "member_count": 0,
    }


@router.delete("/{group_id}", status_code=204)
async def delete_group(group_id: int, user=Depends(require_admin)):
    db = await get_db()
    group_name = (await _get_group(db, group_id, "id, name"))["name"]
    # A page with no ACL rows is open to everyone, so dropping the last row
    # on a page restricted to this group would open the page up. Make the
    # admin re-scope those pages first.
    sole = await db.execute_fetchall(
        """SELECT p.title FROM page_acl a JOIN pages p ON p.id = a.page_id
           WHERE a.principal_type = 'group' AND a.principal_id = ?
             AND NOT EXISTS (SELECT 1 FROM page_acl o WHERE o.page_id = a.page_id
                             AND NOT (o.principal_type = 'group' AND o.principal_id = ?))
           ORDER BY p.title""",
        (group_id, group_id),
    )
    if sole:
        titles = ", ".join(r["title"] for r in sole[:5]) + (" …" if len(sole) > 5 else "")
        raise HTTPException(
            status_code=409,
            detail=f"Pages restricted only to this group would become open to everyone: {titles}. "
                   "Change their access first.",
        )
    # Clean up ACL rows that referenced this group so they don't turn into
    # dangling "grant to unknown group" entries. group_members cascades via
    # the schema's ON DELETE CASCADE.
    async with write_transaction(db):
        await db.execute(
            "DELETE FROM page_acl WHERE principal_type = 'group' AND principal_id = ?",
            (group_id,),
        )
        await db.execute("DELETE FROM groups WHERE id = ?", (group_id,))
        await log_activity(
            db, user["id"], "deleted", "group", group_id,
            {"name": group_name},
        )
    invalidate_readable_cache()


@router.get("/{group_id}/members")
async def list_members(group_id: int, user=Depends(require_real_user)):
    db = await get_db()
    await _get_group(db, group_id)

    rows = await db.execute_fetchall(
        """SELECT u.id, u.username, u.display_name, u.role, gm.added_at
           FROM group_members gm
           JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ?
           ORDER BY u.username""",
        (group_id,),
    )
    return [dict(r) for r in rows]


@router.post("/{group_id}/members", status_code=201)
async def add_member(
    group_id: int,
    body: GroupMemberAdd,
    user=Depends(require_admin),
):
    db = await get_db()
    await _get_group(db, group_id)
    await fetch_one_or_404(db, "SELECT id FROM users WHERE id = ?", (body.user_id,), "User not found")

    async with write_transaction(db):
        await db.execute(
            "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)",
            (group_id, body.user_id),
        )
        await log_activity(
            db, user["id"], "member_added", "group", group_id,
            {"user_id": body.user_id},
        )
    invalidate_readable_cache(body.user_id)
    return {"group_id": group_id, "user_id": body.user_id}


@router.delete("/{group_id}/members/{user_id}", status_code=204)
async def remove_member(
    group_id: int,
    user_id: int,
    user=Depends(require_admin),
):
    db = await get_db()
    async with write_transaction(db):
        await db.execute(
            "DELETE FROM group_members WHERE group_id = ? AND user_id = ?",
            (group_id, user_id),
        )
        await log_activity(
            db, user["id"], "member_removed", "group", group_id,
            {"user_id": user_id},
        )
    invalidate_readable_cache(user_id)
