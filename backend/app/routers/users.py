import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from typing import Optional

from app.auth import (
    check_password_policy,
    hash_password_async,
    require_admin,
    require_real_user,
    revoke_sessions,
)
from app.database import fetch_one_or_404, get_db, write_transaction
from app.services import mfa
from app.services.accounts import (
    DISABLED_PASSWORD_HASH, DISPLAY_NAME_MAX_LEN, derive_username, is_valid_email, pick_unique_username,
)
from app.services import password_setup
from app.services.acl import build_id_clause, list_readable_page_ids, load_page_access, resolve_page_permission

router = APIRouter(prefix="/api/users", tags=["users"])

# Reserved prefix applied to a soft-deleted user's `username` so the original
# name is immediately free for reuse while the row stays put to preserve FK
# references (pages.created_by, page_versions.edited_by, comments.user_id, ...).
TOMBSTONE_PREFIX = "__deleted_"


def _is_reserved(name: str) -> bool:
    return name.startswith(TOMBSTONE_PREFIX)


class UserCreate(BaseModel):
    username: str
    password: str
    role: str = "editor"


class UserInvite(BaseModel):
    email: str
    display_name: Optional[str] = Field(default=None, max_length=DISPLAY_NAME_MAX_LEN)
    username: Optional[str] = None   # defaults to email local-part, de-duped
    role: str = "editor"


class UserUpdate(BaseModel):
    role: Optional[str] = None
    password: Optional[str] = None
    is_active: Optional[bool] = None
    # Admin-set emails are trusted for SSO email linking (see services/oidc.py).
    email: Optional[str] = None


class UserRestore(BaseModel):
    username: Optional[str] = None


@router.get("/mentionable")
async def mentionable_targets(
    page_slug: str = Query(..., description="Slug of the page being edited or commented on"),
    q: str = Query("", description="Substring match on username/display_name/group name"),
    limit: int = Query(10, ge=1, le=20),
    user=Depends(require_real_user),
):
    """Autocomplete candidates for @mention / @@group on a specific page.

    Users are ACL-filtered against ``page_slug`` so we never offer to
    mention someone who can't read the page. Groups are returned without
    membership ACL filtering — the autocomplete is a hint and the
    notification fan-out (`services/mention.py`) re-runs the same ACL
    check per resolved user, so the worst case is a useless suggestion,
    not a leak.
    """
    db = await get_db()
    # The caller must themselves be able to read the page they're editing.
    # Otherwise this endpoint becomes a way to enumerate users-by-page.
    page_id = (await load_page_access(db, user, page_slug, "read")).page["id"]

    pattern = f"%{q}%"
    # Pull a wider candidate set so the per-row ACL check has room to drop
    # users without leaving the result short of `limit`.
    candidate_rows = await db.execute_fetchall(
        """SELECT id, username, display_name, role
           FROM users
           WHERE deleted_at IS NULL AND is_active = 1
             AND (username LIKE ? OR display_name LIKE ?)
           ORDER BY username
           LIMIT ?""",
        (pattern, pattern, limit * 5),
    )

    users_out: list[dict] = []
    for row in candidate_rows:
        if len(users_out) >= limit:
            break
        candidate = dict(row)
        perm = await resolve_page_permission(db, candidate, page_id)
        if perm == "none":
            continue
        users_out.append({
            "username": candidate["username"],
            "display_name": candidate["display_name"] or "",
        })

    group_rows = await db.execute_fetchall(
        """SELECT g.name, g.description,
                  (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS member_count
           FROM groups g
           WHERE g.name LIKE ?
           ORDER BY g.name
           LIMIT ?""",
        (pattern, limit),
    )
    groups_out = [
        {
            "name": r["name"],
            "description": r["description"] or "",
            "member_count": r["member_count"],
        }
        for r in group_rows
    ]

    return {"users": users_out, "groups": groups_out}


# Activity actions surfaced on a user's public profile. Other actions
# (deleted, granted, revoked, token_*, group_*) are admin/audit-flavored
# and would either leak history or just be noise on a "what has this
# person been working on" timeline.
_PROFILE_ACTIONS = ("created", "updated", "commented")
_PROFILE_ACTIVITY_LIMIT = 30


@router.get("/{username}/profile")
async def user_profile(username: str, user=Depends(require_real_user)):
    """Public-ish profile of a single user — identity card + recent activity.

    `require_real_user` keeps anonymous visitors out even when
    ``ANONYMOUS_READ`` is on (a guest enumerating profiles would also be
    enumerating the user roster). Soft-deleted users 404 — matches how
    `/api/users` and the mention autocomplete already pretend they don't
    exist.

    Activity is filtered by the **caller's** readable-page set, not the
    profiled user's; otherwise the timeline would leak titles/slugs of
    pages the viewer can't access. Activity rows whose page has since
    been soft-deleted are dropped via the ``pages`` join.
    """
    db = await get_db()
    row = await fetch_one_or_404(
        db,
        """SELECT id, username, display_name, role, bio, created_at
           FROM users
           WHERE username = ? AND deleted_at IS NULL""",
        (username,),
        "User not found",
    )
    profiled = dict(row)

    readable = await list_readable_page_ids(db, user)
    if not readable:
        recent_activity: list[dict] = []
    else:
        action_placeholders = ",".join("?" for _ in _PROFILE_ACTIONS)
        id_clause, id_params = build_id_clause(readable, column="a.target_id")
        activity_rows = await db.execute_fetchall(
            f"""SELECT a.id, a.action, a.target_id, a.metadata, a.created_at,
                       p.slug AS page_slug, p.title AS page_title
                  FROM activity_log a
                  JOIN pages p ON p.id = a.target_id
                 WHERE a.user_id = ?
                   AND a.target_type = 'page'
                   AND a.action IN ({action_placeholders})
                   AND p.deleted_at IS NULL
                   AND {id_clause}
                 ORDER BY a.created_at DESC, a.id DESC
                 LIMIT ?""",
            [profiled["id"], *_PROFILE_ACTIONS, *id_params, _PROFILE_ACTIVITY_LIMIT],
        )
        recent_activity = []
        for r in activity_rows:
            entry = {
                "id": r["id"],
                "action": r["action"],
                "page_slug": r["page_slug"],
                "page_title": r["page_title"],
                "created_at": r["created_at"],
            }
            # Surface comment_id so the frontend can deep-link from a
            # 'commented' row to the specific comment thread.
            if r["action"] == "commented" and r["metadata"]:
                try:
                    meta = json.loads(r["metadata"])
                    if "comment_id" in meta:
                        entry["comment_id"] = meta["comment_id"]
                except (ValueError, TypeError):
                    pass
            recent_activity.append(entry)

    return {
        "username": profiled["username"],
        "display_name": profiled["display_name"] or "",
        "role": profiled["role"],
        "bio": profiled["bio"] or "",
        "created_at": profiled["created_at"],
        "recent_activity": recent_activity,
    }


@router.get("/search")
async def search_users(
    q: str = Query("", description="Substring match on username or display_name"),
    limit: int = Query(20, ge=1, le=100),
    active_only: bool = Query(False, description="Leave out deactivated users"),
    user=Depends(require_real_user),
):
    """Username lookup for the AclManager picker.

    ``active_only`` is for the editor's @mention fallback on a page that
    doesn't exist yet: deactivated users are never notified, so they
    shouldn't be suggested. The ACL, group and review-owner pickers keep
    listing suspended accounts, which an admin may still need to manage.

    Returns a minimal shape (id, username, display_name) to keep the
    response small. Available to any authenticated user since the
    alternative is no UI for managing ACLs at all; this does allow
    username enumeration by authenticated users, which is an accepted
    trade-off for a small-team wiki — but **not** by anonymous visitors,
    so this endpoint blocks the synthetic guest even when ANONYMOUS_READ
    is on.
    """
    db = await get_db()
    pattern = f"%{q}%"
    rows = await db.execute_fetchall(
        """SELECT id, username, display_name, role
           FROM users
           WHERE deleted_at IS NULL AND (username LIKE ? OR display_name LIKE ?)
             AND (? = 0 OR is_active = 1)
           ORDER BY username
           LIMIT ?""",
        (pattern, pattern, 1 if active_only else 0, limit),
    )
    return [dict(r) for r in rows]


@router.get("")
async def list_users(
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    include_deleted: bool = Query(False, description="Include soft-deleted users"),
    user=Depends(require_admin),
):
    db = await get_db()
    offset = (page - 1) * per_page
    where = "" if include_deleted else "WHERE deleted_at IS NULL"
    count_rows = await db.execute_fetchall(f"SELECT COUNT(*) as cnt FROM users {where}")
    total = count_rows[0]["cnt"]
    rows = await db.execute_fetchall(
        f"""SELECT id, username, original_username, role, email, email_trusted,
                   is_active, deleted_at, created_at,
                   password_hash != ? AS has_password,
                   (? AND password_hash = ? AND NOT EXISTS (
                       SELECT 1 FROM auth_identities a WHERE a.user_id = users.id
                   )) AS can_setup_link,
                   EXISTS (SELECT 1 FROM user_mfa m
                           WHERE m.user_id = users.id AND m.enabled_at IS NOT NULL) AS mfa_enabled
            FROM users {where}
            ORDER BY id LIMIT ? OFFSET ?""",
        (DISABLED_PASSWORD_HASH, 1 if password_setup.enabled() else 0, DISABLED_PASSWORD_HASH,
         per_page, offset),
    )
    return {
        "users": [dict(r) for r in rows],
        "total": total,
        "page": page,
        "per_page": per_page,
    }


@router.get("/deleted")
async def list_deleted_users(user=Depends(require_admin)):
    """Trash list: soft-deleted users with their original username preserved."""
    db = await get_db()
    rows = await db.execute_fetchall(
        """SELECT id, original_username, display_name, email, role, deleted_at, created_at
           FROM users
           WHERE deleted_at IS NOT NULL
           ORDER BY deleted_at DESC"""
    )
    return [dict(r) for r in rows]


ALLOWED_ROLES = ("admin", "editor", "viewer")


@router.post("", status_code=201)
async def create_user(body: UserCreate, user=Depends(require_admin)):
    if body.role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail="Role must be admin, editor, or viewer")
    if _is_reserved(body.username):
        raise HTTPException(status_code=400, detail="Username prefix is reserved")
    db = await get_db()
    # Deleted users have tombstone usernames so they won't match here; the
    # uniqueness check naturally only considers the active namespace.
    existing = await db.execute_fetchall(
        "SELECT id FROM users WHERE username = ?", (body.username,)
    )
    if existing:
        raise HTTPException(status_code=409, detail="Username already exists")
    await check_password_policy(body.password)
    pw_hash = await hash_password_async(body.password)
    async with write_transaction(db):
        cursor = await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
            (body.username, pw_hash, body.role),
        )
    row = await db.execute_fetchall(
        "SELECT id, username, role, created_at FROM users WHERE id = ?",
        (cursor.lastrowid,),
    )
    return dict(row[0])


@router.post("/invite", status_code=201)
async def invite_user(body: UserInvite, user=Depends(require_admin)):
    """Pre-provision a user account by email.

    The row is created with a disabled password hash ('!') — the invitee can
    then sign in via OIDC and will be matched to this shell by email. Safe
    under invitation-only mode (OIDC_ALLOW_SIGNUP=false) where only pre-
    provisioned users can reach the app.

    Nothing is emailed, and a site may have no SSO at all, so the response
    also carries a one-time setup link (``setup_path``, relative to the site)
    the admin can hand over; the invitee picks a password on it instead.
    """
    email = (body.email or "").strip().lower()
    if not is_valid_email(email):
        raise HTTPException(status_code=400, detail="A valid email is required")
    if body.role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail="Role must be admin, editor, or viewer")

    candidate = (body.username or "").strip() or derive_username(email)
    if _is_reserved(candidate):
        raise HTTPException(status_code=400, detail="Username prefix is reserved")

    db = await get_db()

    # Don't silently clobber an existing account with the same email.
    existing_email = await db.execute_fetchall(
        "SELECT id FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL",
        (email,),
    )
    if existing_email:
        raise HTTPException(status_code=409, detail="A user with this email already exists")

    # If admin-chosen username collides, suffix until unique; if they passed
    # an explicit username and it collides, reject rather than silently renaming.
    username = candidate
    if body.username:
        clash = await db.execute_fetchall(
            "SELECT id FROM users WHERE username = ?", (username,)
        )
        if clash:
            raise HTTPException(status_code=409, detail="Username already exists")
    else:
        username = await pick_unique_username(db, candidate)
        if username is None:
            raise HTTPException(status_code=500, detail="Could not find an available username")

    display_name = (body.display_name or "").strip()
    async with write_transaction(db):
        cursor = await db.execute(
            """INSERT INTO users (username, password_hash, role, display_name, email)
               VALUES (?, ?, ?, ?, ?)""",
            (username, DISABLED_PASSWORD_HASH, body.role, display_name, email),
        )
    row = await db.execute_fetchall(
        """SELECT id, username, role, display_name, email, created_at
           FROM users WHERE id = ?""",
        (cursor.lastrowid,),
    )
    return {**dict(row[0]), **(await password_setup.issue(db, cursor.lastrowid) or {})}


@router.post("/{user_id}/setup-link")
async def new_setup_link(user_id: int, user=Depends(require_admin)):
    """Issue a fresh one-time setup link for an invited account nobody has
    claimed yet, e.g. after the first one expired or went to the wrong
    person. Every earlier link for the account stops working."""
    db = await get_db()
    await fetch_one_or_404(
        db, "SELECT id FROM users WHERE id = ? AND deleted_at IS NULL",
        (user_id,), "User not found"
    )
    if not password_setup.enabled():
        raise HTTPException(
            status_code=400,
            detail="Setup links are off while LDAP is enabled: the person signs in with LDAP",
        )
    link = await password_setup.issue(db, user_id)
    if link is None:
        raise HTTPException(
            status_code=400,
            detail="Setup links are only for active accounts that have no password "
                   "and have not signed in through SSO or LDAP yet",
        )
    return link


@router.put("/{user_id}")
async def update_user(user_id: int, body: UserUpdate, user=Depends(require_admin)):
    db = await get_db()
    await fetch_one_or_404(
        db, "SELECT id, username, role FROM users WHERE id = ? AND deleted_at IS NULL",
        (user_id,), "User not found"
    )

    updates = []
    values = []
    if body.role is not None:
        if body.role not in ALLOWED_ROLES:
            raise HTTPException(status_code=400, detail="Role must be admin, editor, or viewer")
        # Prevent last admin from demoting themselves
        if user_id == user["id"] and body.role != "admin":
            admin_count = await db.execute_fetchall(
                "SELECT COUNT(*) as cnt FROM users WHERE role = 'admin' AND deleted_at IS NULL"
            )
            if admin_count[0]["cnt"] <= 1:
                raise HTTPException(
                    status_code=400,
                    detail="Cannot demote the last admin",
                )
        updates.append("role = ?")
        values.append(body.role)
    if body.password is not None:
        await check_password_policy(body.password)
        updates.append("password_hash = ?")
        values.append(await hash_password_async(body.password))
    if body.email is not None:
        email = body.email.strip().lower()
        if email and not is_valid_email(email):
            raise HTTPException(status_code=400, detail="A valid email is required")
        if email:
            taken = await db.execute_fetchall(
                "SELECT 1 FROM users WHERE LOWER(email) = ? AND id != ? AND deleted_at IS NULL",
                (email, user_id),
            )
            if taken:
                raise HTTPException(status_code=409, detail="Email is already in use")
        updates.append("email = ?")
        values.append(email)
        updates.append("email_trusted = 1")
    if body.is_active is not None:
        # Suspending an account (is_active=0) locks the user out on every
        # credential path without deleting their data. Guard the same two
        # footguns as role demotion: don't let an admin lock themselves out,
        # and don't disable the last remaining admin.
        if not body.is_active:
            if user_id == user["id"]:
                raise HTTPException(
                    status_code=400, detail="Cannot deactivate yourself"
                )
            target_admin = await db.execute_fetchall(
                "SELECT 1 FROM users WHERE id = ? AND role = 'admin'", (user_id,)
            )
            if target_admin:
                admin_count = await db.execute_fetchall(
                    "SELECT COUNT(*) as cnt FROM users "
                    "WHERE role = 'admin' AND deleted_at IS NULL AND is_active = 1"
                )
                if admin_count[0]["cnt"] <= 1:
                    raise HTTPException(
                        status_code=400, detail="Cannot deactivate the last admin"
                    )
        updates.append("is_active = ?")
        values.append(1 if body.is_active else 0)

    if updates:
        values.append(user_id)
        async with write_transaction(db):
            await db.execute(
                f"UPDATE users SET {', '.join(updates)} WHERE id = ?", values
            )
            # A password reset or suspension must also end the sessions the
            # user (or whoever stole their cookie) already holds.
            if body.password is not None or body.is_active is False:
                await revoke_sessions(db, user_id)

    row = await db.execute_fetchall(
        "SELECT id, username, role, is_active, created_at FROM users WHERE id = ?",
        (user_id,),
    )
    return dict(row[0])


@router.delete("/{user_id}/mfa", status_code=204)
async def reset_user_mfa(user_id: int, user=Depends(require_admin)):
    """使用者遺失驗證器又沒有復原碼時，由管理員清掉綁定；下次只用密碼登入。"""
    db = await get_db()
    await fetch_one_or_404(
        db, "SELECT id FROM users WHERE id = ? AND deleted_at IS NULL",
        (user_id,), "User not found"
    )
    async with write_transaction(db):
        await mfa.remove(db, user_id)
        await revoke_sessions(db, user_id)


@router.delete("/{user_id}", status_code=204)
async def delete_user(user_id: int, user=Depends(require_admin)):
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    db = await get_db()
    await fetch_one_or_404(
        db, "SELECT id FROM users WHERE id = ? AND deleted_at IS NULL",
        (user_id,), "User not found"
    )
    # No "last admin" guard here: `require_admin` means the caller is an
    # admin, the self-check above ensures they differ from the target, so at
    # least two admins exist whenever this point is reached.

    # Soft-delete: keep the row (FKs still resolve) but rename `username` to a
    # tombstone that is guaranteed unique. The epoch suffix covers the
    # delete → restore → delete loop for the same user id.
    async with write_transaction(db):
        await db.execute(
            """UPDATE users
               SET deleted_at = CURRENT_TIMESTAMP,
                   original_username = username,
                   username = '__deleted_' || id || '_' || strftime('%s','now')
               WHERE id = ?""",
            (user_id,),
        )
        # Drop SSO/LDAP bindings so re-inviting the same email cleanly relinks
        # to the new user row. Leaving them behind causes the old (provider,sub)
        # to resolve to the tombstoned user forever, returning `user_disabled`.
        await db.execute(
            "DELETE FROM auth_identities WHERE user_id = ?", (user_id,),
        )
        # End the account's sessions, API tokens and setup links; a restore
        # must not bring them back.
        await revoke_sessions(db, user_id)


@router.post("/{user_id}/restore")
async def restore_user(user_id: int, body: UserRestore, user=Depends(require_admin)):
    db = await get_db()
    row = await fetch_one_or_404(
        db, "SELECT id, original_username FROM users WHERE id = ? AND deleted_at IS NOT NULL",
        (user_id,), "Deleted user not found"
    )

    target = (body.username or row["original_username"] or "").strip()
    if not target:
        raise HTTPException(status_code=400, detail="Username required for restore")
    if _is_reserved(target):
        raise HTTPException(status_code=400, detail="Username prefix is reserved")

    # UPDATE relies on the UNIQUE(username) constraint to reject collisions —
    # catching IntegrityError closes the TOCTOU window that a SELECT-then-UPDATE
    # check would open if two admins restored into the same slot concurrently.
    # write_transaction handles rollback on the IntegrityError before we re-raise.
    try:
        async with write_transaction(db):
            await db.execute(
                """UPDATE users
                   SET deleted_at = NULL,
                       original_username = NULL,
                       username = ?
                   WHERE id = ?""",
                (target, user_id),
            )
    except sqlite3.IntegrityError:
        raise HTTPException(
            status_code=409,
            detail=f"Username '{target}' is taken; choose a different one",
        )
    row = await db.execute_fetchall(
        "SELECT id, username, role, created_at FROM users WHERE id = ?", (user_id,)
    )
    return dict(row[0])
