"""Page + media ACL resolution.

Single source of truth for "can user X do Y to page/media Z". Routers must
call these helpers instead of doing their own role/creator checks. Where
practical, prefer the FastAPI dependency factories `page_dep("read")` /
`page_dep("write")` / `page_dep("manage")` exported below — they fold
slug-resolution and the permission check into the route signature so a
new endpoint cannot accidentally skip the check.

Resolution model (see /docs or the original plan for the full rationale):

- `admin` role bypasses all ACL checks.
- Per-page ACL rows live in `page_acl`, keyed by `(page_id, principal_type,
  principal_id)` where principal is either a user or a group.
- To resolve a user's permission on a page, walk from the page up through
  `parent_id` and find the shallowest ancestor (the "anchor") that has any
  ACL row. At that anchor, collect every row matching the user (direct user
  row OR a group the user belongs to) and pick the most permissive
  (`manage` > `write` > `read`). If no row matches, return `none`.
- If no anchor exists anywhere in the chain, the page is open by default:
  editors get `write`, viewers get `read`.
- On an unrestricted page (no anchor), its creator is promoted from `write`
  to `manage` on that page (not its descendants). Inside a restricted space
  only explicit `manage` grants (or admin) count: the space's ACL decides
  who may re-scope pages in it, not whoever happened to write them.
- `manage` = `write` plus control over who can see the page: editing its
  ACL, toggling `is_public`, and moves that change which ACL it inherits.
  Open-default write only lets editors edit content, not re-scope a page.
- `viewer` role is capped at `read` even when an ACL row would grant more.
- 有根頁面的 API token（`token_root_page_id`）在該頁子樹外最多 `read`；
  讀取仍照上面的 ACL 規則。
- Media permission = union of its referencing live pages. Orphan media
  (no live references) is accessible to its uploader and admins only.
"""

import json
import time
from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, HTTPException

from app.database import fetch_large, fetch_one_or_404, get_db

# SQLite recursive-CTE safety cap: the parent chain should never be this
# deep in real wikis, but the cap prevents a corrupted cyclic chain from
# locking the DB. Writes are already cycle-checked in pages.py.
_MAX_CHAIN_DEPTH = 50
# Create and move keep every page within this many ancestors, so the chain
# walks above always reach the top. A chain they can't finish is treated as
# restricted: an unseen anchor above the cut-off may well exist.
MAX_PAGE_ANCESTORS = _MAX_CHAIN_DEPTH

# ── In-memory TTL cache for list_readable_page_ids ──────────────────
# Key: user_id → (monotonic_timestamp, frozenset[int])
# Cleared by invalidate_readable_cache() on ACL / group-membership writes.
_readable_cache: dict[int, tuple[float, frozenset[int]]] = {}
_READABLE_CACHE_TTL = 30  # seconds


def build_id_clause(ids, column: str = "id") -> tuple[str, list]:
    """SQL fragment + params for ``{column} IN (SELECT value FROM json_each(?))``.

    Uses ``json_each`` rather than inline ``IN (?,?,...)`` to avoid hitting
    SQLite's ``SQLITE_MAX_VARIABLE_NUMBER`` (default 999) when callers feed
    in the full readable-page set on a wiki with thousands of pages. For an
    empty set returns a clause that never matches so downstream SQL can be
    composed without branching.
    """
    if not ids:
        return "0 = 1", []
    return f"{column} IN (SELECT value FROM json_each(?))", [json.dumps(list(ids))]


def invalidate_readable_cache(user_id: int | None = None):
    """Drop cached readable-page sets.

    Call with ``user_id`` when only one user's view may have changed (e.g.
    a group-membership edit), or with ``None`` to flush the whole cache
    (e.g. after a page_acl write that could affect multiple users).
    """
    if user_id is None:
        _readable_cache.clear()
    else:
        _readable_cache.pop(user_id, None)


async def _user_group_ids(db, user_id: int) -> list[int]:
    # The synthetic anonymous user (id=0) is never in any group; skip the
    # round-trip and return early so list/tree/search calls stay cheap.
    if user_id == 0:
        return []
    rows = await db.execute_fetchall(
        "SELECT group_id FROM group_members WHERE user_id = ?", (user_id,)
    )
    return [r["group_id"] for r in rows]


# Ordered weakest → strongest. `admin` is the site role, never an ACL row.
PERMISSION_ORDER = ("none", "read", "write", "manage", "admin")
_RANK = {p: i for i, p in enumerate(PERMISSION_ORDER)}


def has_permission(permission: str | None, level: str) -> bool:
    """True if `permission` (as returned by `resolve_page_permission`) is at
    least `level`. Use this instead of comparing strings so that a stronger
    level (e.g. `manage`) always satisfies a weaker check (e.g. `write`)."""
    return _RANK.get(permission or "none", 0) >= _RANK[level]


def _cap_for_role(role: str, permission: str) -> str:
    if role == "viewer" and has_permission(permission, "write"):
        return "read"
    return permission


async def _creator_upgrade(db, user: dict, page_id: int, permission: str) -> str:
    """Promote the page creator from `write` to `manage` on their own page."""
    if permission != "write" or not user.get("id"):
        return permission
    rows = await db.execute_fetchall("SELECT created_by FROM pages WHERE id = ?", (page_id,))
    if rows and rows[0]["created_by"] == user["id"]:
        return "manage"
    return permission


async def resolve_page_permission(db, user: dict, page_id: int) -> str:
    """Return one of `'admin' | 'manage' | 'write' | 'read' | 'none'`."""
    role = user.get("role") or "editor"
    if role == "admin":
        return "admin"

    group_ids = await _user_group_ids(db, user["id"])

    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
               WHERE c.parent_id IS NOT NULL AND c.depth < {_MAX_CHAIN_DEPTH}
             )
             SELECT c.depth, a.principal_type, a.principal_id, a.permission
             FROM chain c
             JOIN page_acl a ON a.page_id = c.id
             ORDER BY c.depth ASC""",
        (page_id,),
    )

    if not rows:
        if await count_ancestors(db, page_id) > MAX_PAGE_ANCESTORS:
            return "none"
        # No anchor anywhere in chain → open default; the creator owns it.
        best = "write"
        if role != "viewer":
            best = await _creator_upgrade(db, user, page_id, best)
    else:
        anchor_depth = rows[0]["depth"]
        best = "none"
        for r in rows:
            if r["depth"] != anchor_depth:
                break  # rows are ordered by depth ASC; done with anchor
            matches = (
                (r["principal_type"] == "user" and r["principal_id"] == user["id"])
                or (r["principal_type"] == "group" and r["principal_id"] in group_ids)
            )
            if matches and _RANK[r["permission"]] > _RANK[best]:
                best = r["permission"]

    if best == "none":
        return "none"
    best = _cap_for_role(role, best)
    root_id = user.get("token_root_page_id")
    if root_id is not None and not await _in_subtree(db, page_id, root_id):
        return "read"
    return best


async def _in_subtree(db, page_id: int, root_id: int) -> bool:
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
               WHERE c.parent_id IS NOT NULL AND c.depth < {_MAX_CHAIN_DEPTH}
             )
             SELECT 1 FROM chain WHERE id = ? LIMIT 1""",
        (page_id, root_id),
    )
    return bool(rows)


def require_top_level_allowed(user: dict) -> None:
    """限定子樹的 token 不能把頁面放到頂層：頂層一定在子樹外。"""
    if user.get("token_root_page_id") is not None:
        raise HTTPException(
            status_code=403,
            detail="This API token is limited to a page subtree and cannot place pages at the top level",
        )


async def count_ancestors(db, page_id: int) -> int:
    """How many ancestors `page_id` has, counting at most MAX_PAGE_ANCESTORS + 1."""
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
               WHERE c.parent_id IS NOT NULL AND c.depth <= {MAX_PAGE_ANCESTORS}
             )
             SELECT COALESCE(MAX(depth), 0) AS n FROM chain""",
        (page_id,),
    )
    return rows[0]["n"]


async def subtree_height(db, page_id: int) -> int:
    """Levels of live descendants below `page_id`, counting at most MAX_PAGE_ANCESTORS + 1."""
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE sub(id, depth) AS (
               SELECT id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, s.depth + 1
               FROM pages p JOIN sub s ON p.parent_id = s.id
               WHERE p.deleted_at IS NULL AND s.depth <= {MAX_PAGE_ANCESTORS}
             )
             SELECT COALESCE(MAX(depth), 0) AS n FROM sub""",
        (page_id,),
    )
    return rows[0]["n"]


async def require_readable(db, user: dict, page_id: int, detail: str = "Page not found") -> str:
    """Resolve ``user``'s permission on ``page_id``; 404 (``detail``) when it
    is ``none``, so a denied caller can't tell the page exists."""
    perm = await resolve_page_permission(db, user, page_id)
    if perm == "none":
        raise HTTPException(status_code=404, detail=detail)
    return perm


async def find_acl_anchor(db, page_id: int | None) -> int | None:
    """Id of the shallowest page in `page_id`'s chain (itself included) that
    has ACL rows — the page whose rules decide access — or None when the
    chain is unrestricted. `page_id=None` (the top level) has no anchor."""
    if page_id is None:
        return None
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE chain(id, parent_id, depth) AS (
               SELECT id, parent_id, 0 FROM pages WHERE id = ?
               UNION ALL
               SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
               WHERE c.parent_id IS NOT NULL AND c.depth < {_MAX_CHAIN_DEPTH}
             )
             SELECT c.id FROM chain c
             WHERE EXISTS (SELECT 1 FROM page_acl a WHERE a.page_id = c.id)
             ORDER BY c.depth ASC LIMIT 1""",
        (page_id,),
    )
    return rows[0]["id"] if rows else None


_RESCOPE_LISTED_PAGES = 5


async def require_manage_on_rescoped_pages(db, user: dict, root_id: int, action: str) -> None:
    """讓 `root_id` 的子樹改由別組規則決定權限前（設第一組 ACL、換 anchor 的移動），
    呼叫者必須對每一張會被改到的頁都有 manage，否則 403 並列出擋住的頁與作者。

    開放區的 manage 只屬於建立者自己那一頁；只檢查子樹的根，等於讓一頁的 manage
    決定底下別人的頁誰看得到。自帶規則的子頁不受影響，連同它的子樹略過。已在垃圾桶
    的頁也算，否則它們會在還原時落進沒有人以 manage 同意過的規則。
    要在寫入交易內、變更之前呼叫，同時發生的移動或 ACL 變更才插不進檢查與寫入之間。
    """
    if user.get("role") == "admin":
        return
    rows = await db.execute_fetchall(
        f"""WITH RECURSIVE sub(id, depth) AS (
               SELECT id, 0 FROM pages
               WHERE id = ? AND NOT EXISTS (SELECT 1 FROM page_acl a WHERE a.page_id = pages.id)
               UNION ALL
               SELECT p.id, s.depth + 1
               FROM pages p JOIN sub s ON p.parent_id = s.id
               WHERE s.depth <= {MAX_PAGE_ANCESTORS}
                 AND NOT EXISTS (SELECT 1 FROM page_acl a WHERE a.page_id = p.id)
             )
             SELECT p.id, p.title, u.username
             FROM sub JOIN pages p ON p.id = sub.id
             LEFT JOIN users u ON u.id = p.created_by
             ORDER BY sub.depth, p.id""",
        (root_id,),
    )
    blocked = [
        r for r in rows
        if not has_permission(await resolve_page_permission(db, user, r["id"]), "manage")
    ]
    if not blocked:
        return
    names = [
        f"{r['title']} ({r['username']})" if r["username"] else r["title"]
        for r in blocked[:_RESCOPE_LISTED_PAGES]
    ]
    if len(blocked) > _RESCOPE_LISTED_PAGES:
        names.append(f"and {len(blocked) - _RESCOPE_LISTED_PAGES} more")
    raise HTTPException(
        status_code=403,
        detail=f"{action} would change who can access pages you don't manage: {', '.join(names)}",
    )


async def list_readable_page_ids(db, user: dict) -> set[int]:
    """Return the set of live page IDs the user can read.

    Used by list/tree/graph/search/export/etc. to filter result sets
    efficiently in SQL rather than per-row Python loops.

    Results are cached per-user for ``_READABLE_CACHE_TTL`` seconds to
    avoid re-running the recursive CTE on every sidebar / search request.
    """
    role = user.get("role") or "editor"

    if role == "admin":
        all_rows = await fetch_large(db, "id", "SELECT id FROM pages WHERE deleted_at IS NULL")
        return {page_id for [page_id] in all_rows}

    user_id = user["id"]
    now = time.monotonic()
    cached = _readable_cache.get(user_id)
    if cached and now - cached[0] < _READABLE_CACHE_TTL:
        return cached[1]

    group_ids = await _user_group_ids(db, user["id"])

    if group_ids:
        group_placeholders = ",".join("?" * len(group_ids))
        group_clause = (
            f"(pa.principal_type = 'group' AND pa.principal_id IN ({group_placeholders}))"
        )
        group_params = list(group_ids)
    else:
        # No groups → make the clause never match.
        group_clause = "0"
        group_params = []

    sql = f"""
    WITH RECURSIVE
      chain(page_id, ancestor_id, depth) AS (
        SELECT id, id, 0 FROM pages WHERE deleted_at IS NULL
        UNION ALL
        SELECT c.page_id, p.parent_id, c.depth + 1
        FROM chain c
        JOIN pages p ON p.id = c.ancestor_id
        WHERE p.parent_id IS NOT NULL AND c.depth < {_MAX_CHAIN_DEPTH}
      ),
      acl_depths AS (
        SELECT c.page_id, MIN(c.depth) AS anchor_depth
        FROM chain c
        WHERE EXISTS (SELECT 1 FROM page_acl WHERE page_id = c.ancestor_id)
        GROUP BY c.page_id
      )
    SELECT DISTINCT p.id AS id
    FROM pages p
    WHERE p.deleted_at IS NULL
      AND (
        (
          NOT EXISTS (SELECT 1 FROM acl_depths ad WHERE ad.page_id = p.id)
          -- 鏈在上限處被截斷：上面可能還有沒看到的限制，視為受限
          AND NOT EXISTS (
            SELECT 1 FROM chain c3 JOIN pages a3 ON a3.id = c3.ancestor_id
            WHERE c3.page_id = p.id AND c3.depth = {_MAX_CHAIN_DEPTH} AND a3.parent_id IS NOT NULL
          )
        )
        OR EXISTS (
          SELECT 1
          FROM chain c2
          JOIN acl_depths ad2
            ON ad2.page_id = c2.page_id AND ad2.anchor_depth = c2.depth
          JOIN page_acl pa ON pa.page_id = c2.ancestor_id
          WHERE c2.page_id = p.id
            AND (
              (pa.principal_type = 'user' AND pa.principal_id = ?)
              OR {group_clause}
            )
        )
      )
    """
    params = [user["id"]] + group_params
    rows = await fetch_large(db, "id", sql, params)
    result = frozenset(page_id for [page_id] in rows)
    _readable_cache[user_id] = (now, result)
    return result


PermLevel = Literal["read", "write", "manage"]


@dataclass
class PageAccess:
    """What a slug-resolving ACL dependency hands a route.

    Keeping the page row, the resolved permission, and the user together so
    handlers don't need a second `SELECT * FROM pages WHERE slug = ?` after
    the dependency has already done one.
    """
    page: dict
    permission: str
    user: dict


def page_dep(level: PermLevel):
    """FastAPI dependency factory that resolves `slug` and enforces ACL.

    Usage in a route::

        @router.get("/{slug}")
        async def view(ctx: PageAccess = Depends(page_dep("read"))):
            ...

    The factory:

      1. Looks up the live page row by the path's ``slug`` parameter.
         404s if missing/soft-deleted, matching the app's policy of not
         leaking page existence to unauthorised viewers.
      2. Resolves the caller's effective permission via
         `resolve_page_permission` and 404s if the answer is `none`
         (so a denied user is indistinguishable from "doesn't exist").
      3. For ``write`` and ``manage`` levels, additionally bounces the
         synthetic anonymous guest (401) and the ``viewer`` role (403),
         so a route never has to repeat those checks. This collapses
         what used to be three separate guards into one Depends.

    ``manage`` additionally requires the caller to resolve to ``manage``
    (page creator or an explicit ACL grant) or be an admin.
    """
    if level not in ("read", "write", "manage"):
        raise ValueError(f"page_dep: invalid level {level!r}")

    # Local import to avoid an at-import-time cycle through app.routers.*
    # importing this module while it imports them.
    from app.auth import get_current_user

    async def _dep(slug: str, user=Depends(get_current_user)) -> PageAccess:
        return await load_page_access(await get_db(), user, slug, level)

    return _dep


async def load_page_access(db, user: dict, slug: str, level: PermLevel) -> PageAccess:
    """Resolve ``slug`` to a live page and enforce ``level`` for ``user``.

    The body of `page_dep`, callable outside a FastAPI dependency (e.g. MCP
    tools). Raises the same HTTPExceptions the dependency does.
    """
    page = dict(await fetch_one_or_404(
        db, "SELECT * FROM pages WHERE slug = ? AND deleted_at IS NULL", (slug,), "Page not found"
    ))

    perm = await require_readable(db, user, page["id"])

    if level in ("write", "manage"):
        # Viewer cap fires first so that anonymous (role='viewer') keeps
        # the existing 403 response. The 401 branch only matters if a
        # future flow surfaces an anonymous user with a non-viewer role.
        if (user.get("role") or "editor") == "viewer":
            raise HTTPException(
                status_code=403,
                detail="Viewers cannot perform this action",
            )
        if user.get("anonymous"):
            raise HTTPException(status_code=401, detail="Login required")
        if not has_permission(perm, "write"):
            raise HTTPException(
                status_code=403,
                detail="You do not have write permission on this page",
            )
        if level == "manage" and not has_permission(perm, "manage"):
            raise HTTPException(
                status_code=403,
                detail="Only the page owner or someone with manage permission can do this",
            )

    return PageAccess(page=page, permission=perm, user=user)


async def can_read_media(db, user: dict, media_id: int) -> bool:
    """True if the user can read the given media file.

    Admins always can. Otherwise: if any live referencing page is readable,
    the media is. Orphan media (no live references) is accessible only to
    its uploader (admins fall through the admin short-circuit above).
    """
    if (user.get("role") or "editor") == "admin":
        return True

    ref_rows = await db.execute_fetchall(
        """SELECT mr.page_id
           FROM media_references mr
           JOIN pages p ON p.id = mr.page_id
           WHERE mr.media_id = ? AND p.deleted_at IS NULL""",
        (media_id,),
    )

    if not ref_rows:
        # Orphan — uploader only. Short-circuit the synthetic guest so a
        # future media row with `uploaded_by=0` (which shouldn't exist, but
        # defensive) can't accidentally return True for every guest.
        if user.get("anonymous") or user.get("id") == 0:
            return False
        media = await db.execute_fetchall(
            "SELECT uploaded_by FROM media WHERE id = ?", (media_id,)
        )
        if not media:
            return False
        return media[0]["uploaded_by"] == user["id"]

    # Use the cached readable-set instead of N individual resolve calls.
    readable = await list_readable_page_ids(db, user)
    return any(r["page_id"] in readable for r in ref_rows)
