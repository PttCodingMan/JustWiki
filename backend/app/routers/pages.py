import hashlib
import random
import time
from fastapi import APIRouter, HTTPException, Depends, Query
from fastapi.responses import JSONResponse
from app.config import settings
from app.schemas import PageCreate, PageUpdate, PageResponse, PageListResponse, PageMoveRequest
from app.auth import get_current_user
from app.database import get_db, write_transaction
from app.services.acl import (
    PageAccess,
    build_id_clause,
    has_permission,
    invalidate_readable_cache,
    list_readable_page_ids,
    page_dep,
    resolve_page_permission,
)
from app.services.page_trash import list_live_descendants
from app.services.search import remove_from_search_index
from app.services.page_review import get_page_review
from app.services.page_thanks import get_page_thanks
from app.services.page_queries import fetch_page_detail, list_backlinks, list_child_pages
from app.services import page_writes
from app.routers.activity import log_activity
from app.services.notifications import (
    notify_page_deleted,
)

router = APIRouter(prefix="/api/pages", tags=["pages"])


def _view_dedup_key(user_id: int, page_id: int) -> str:
    """Keyed on sha256(user|page|SECRET_KEY) so a plain DB dump doesn't expose
    reading history — note that an attacker with both the DB and SECRET_KEY
    can still brute-force the small user_id × page_id space."""
    return hashlib.sha256(
        f"u:{user_id}|{page_id}|{settings.SECRET_KEY.get_secret_value()}".encode()
    ).hexdigest()


def _view_cutoff(now: int) -> int:
    return now - settings.VIEW_DEDUP_MINUTES * 60


async def _viewed_recently(db, dedup_key: str) -> bool:
    """Read-only pre-check so a deduped view never takes the writer lock.
    `_should_count_view` still decides; this only skips the obvious repeats."""
    rows = await db.execute_fetchall(
        "SELECT 1 FROM view_dedup WHERE dedup_key = ? AND last_viewed_at >= ?",
        (dedup_key, _view_cutoff(int(time.time()))),
    )
    return bool(rows)


async def _should_count_view(db, dedup_key: str, page_id: int) -> bool:
    """Record this view and return True if it should bump view_count.

    Counts at most once per (user, page) per VIEW_DEDUP_MINUTES.
    """
    now = int(time.time())
    cutoff = _view_cutoff(now)

    # Single-statement UPSERT so two concurrent views for the same key can't
    # both see no row and race on INSERT. The WHERE clause makes the UPDATE
    # branch a no-op while still inside the cooldown window, so rowcount
    # cleanly distinguishes "counted" (1) from "deduped" (0).
    cursor = await db.execute(
        """
        INSERT INTO view_dedup (dedup_key, page_id, last_viewed_at)
        VALUES (?, ?, ?)
        ON CONFLICT(dedup_key) DO UPDATE SET last_viewed_at = excluded.last_viewed_at
          WHERE view_dedup.last_viewed_at < ?
        """,
        (dedup_key, page_id, now, cutoff),
    )
    if cursor.rowcount != 1:
        return False

    # Opportunistic cleanup so the table doesn't grow unbounded. 1% of counted
    # views prune expired rows — amortises cleanup across traffic, no cron needed.
    if random.random() < 0.01:
        await db.execute(
            "DELETE FROM view_dedup WHERE last_viewed_at < ?", (cutoff,)
        )
    return True


@router.get("", response_model=PageListResponse)
async def list_pages(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    parent_id: int | None = None,
    user=Depends(get_current_user),
):
    db = await get_db()
    offset = (page - 1) * per_page

    readable = await list_readable_page_ids(db, user)
    id_clause, id_params = build_id_clause(readable)

    where = f"WHERE deleted_at IS NULL AND {id_clause}"
    params: list = list(id_params)
    if parent_id is not None:
        where += " AND parent_id = ?"
        params.append(parent_id)

    count_row = await db.execute_fetchall(
        f"SELECT COUNT(*) as cnt FROM pages {where}", params
    )
    total = count_row[0]["cnt"]

    rows = await db.execute_fetchall(
        # `id` tiebreak makes the order total — without it, pages sharing
        # sort_order and a same-second updated_at can duplicate/skip across
        # LIMIT/OFFSET pages.
        f"SELECT * FROM pages {where} ORDER BY sort_order, updated_at DESC, id DESC LIMIT ? OFFSET ?",
        params + [per_page, offset],
    )
    pages = [dict(r) for r in rows]
    return {"pages": pages, "total": total, "page": page, "per_page": per_page}


@router.get("/tree")
async def page_tree(user=Depends(get_current_user)):
    db = await get_db()
    readable = await list_readable_page_ids(db, user)
    rows = await db.execute_fetchall(
        "SELECT id, slug, title, parent_id, sort_order, is_guide FROM pages "
        "WHERE deleted_at IS NULL ORDER BY sort_order, title"
    )
    # 在 Python 用集合過濾：把幾千個 id 經 json_each 交給 SQLite 比對，比整張表掃一遍還慢
    all_pages = [
        {**dict(r), "is_guide": bool(r["is_guide"])} for r in rows if r["id"] in readable
    ]

    # Reparent: if a page's parent is filtered out (not readable), promote
    # the page to a tree root so the user can still find it. Otherwise the
    # node would be orphaned and never rendered.
    readable_in_result = {p["id"] for p in all_pages}
    for p in all_pages:
        if p["parent_id"] is not None and p["parent_id"] not in readable_in_result:
            p["parent_id"] = None

    # Defensive: protect against any cycle in the stored parent_id chain.
    # New writes are validated in update_page/move_page/create_page, but a
    # pre-existing or externally-corrupted DB could still contain a cycle —
    # without this guard, build_tree would recurse forever.
    visited: set[int] = set()
    children_of: dict[int | None, list[dict]] = {}
    for p in all_pages:
        children_of.setdefault(p["parent_id"], []).append(p)

    def build_tree(parent_id):
        result = []
        for child in children_of.get(parent_id, []):
            if child["id"] in visited:
                continue
            visited.add(child["id"])
            child["children"] = build_tree(child["id"])
            result.append(child)
        return result

    # 樹裡只有 JSON 原生型別；跳過 FastAPI 逐個節點的 jsonable_encoder，幾千頁時它佔掉大半時間
    return JSONResponse(build_tree(None))


@router.get("/graph")
async def page_graph(user=Depends(get_current_user)):
    db = await get_db()
    readable = await list_readable_page_ids(db, user)
    id_clause, id_params = build_id_clause(readable)
    pages = await db.execute_fetchall(
        f"SELECT id, slug, title, parent_id FROM pages WHERE deleted_at IS NULL AND {id_clause}",
        id_params,
    )
    visible_ids = {p["id"] for p in pages}

    # A page is a "star" if any visible page lists it as parent. Stars get
    # a larger, always-labelled node on the frontend graph.
    star_ids = {
        p["parent_id"] for p in pages if p["parent_id"] is not None and p["parent_id"] in visible_ids
    }
    nodes = [
        {
            "id": p["id"],
            "slug": p["slug"],
            "title": p["title"],
            "parent_id": p["parent_id"] if p["parent_id"] in visible_ids else None,
            "is_star": p["id"] in star_ids,
        }
        for p in pages
    ]

    backlinks = await db.execute_fetchall("SELECT source_page_id, target_page_id FROM backlinks")
    links = [
        {"source": b["source_page_id"], "target": b["target_page_id"], "type": "wikilink"}
        for b in backlinks
        if b["source_page_id"] in visible_ids and b["target_page_id"] in visible_ids
    ]
    # Hierarchy edges (parent → child) so the graph reflects nesting, not just
    # explicit wikilinks. Frontend renders these differently from wikilinks.
    for p in pages:
        if p["parent_id"] is not None and p["parent_id"] in visible_ids:
            links.append(
                {"source": p["parent_id"], "target": p["id"], "type": "hierarchy"}
            )

    return {"nodes": nodes, "links": links}


@router.post("", response_model=PageResponse, status_code=201)
async def create_page(body: PageCreate, user=Depends(get_current_user)):
    return await page_writes.create_page(await get_db(), user, body)


@router.get("/{slug}", response_model=PageResponse)
async def get_page(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    # `page_dep("read")` already 404'd missing/unreadable pages and resolved
    # the user's effective permission. We re-fetch with the author join
    # because the dependency intentionally returns just the `pages` row.
    db = await get_db()
    user = ctx.user
    permission = ctx.permission
    page = await fetch_page_detail(db, ctx.page["id"])

    # Increment view count (does not bump the content version), deduplicated
    # so refreshes / tab-switches by the same user don't inflate the count.
    # Skip for the synthetic guest: every anonymous viewer would share the
    # same id=0 dedup key, which both makes the count meaningless and lets
    # one IP block all anonymous views from ever counting.
    if not user.get("anonymous"):
        dedup_key = _view_dedup_key(user["id"], page["id"])
        if not await _viewed_recently(db, dedup_key):
            async with write_transaction(db):
                if await _should_count_view(db, dedup_key, page["id"]):
                    await db.execute(
                        "UPDATE pages SET view_count = view_count + 1 WHERE id = ?", (page["id"],)
                    )
                    page["view_count"] += 1

    page["effective_permission"] = permission
    page["review"] = await get_page_review(db, page["id"])
    page["thanks"] = await get_page_thanks(db, page, user)
    return page


@router.put("/{slug}", response_model=PageResponse)
async def update_page(
    slug: str, body: PageUpdate, ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_writes.update_page(await get_db(), ctx, body)


@router.get("/{slug}/children")
async def get_children(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    return await list_child_pages(await get_db(), ctx.user, ctx.page["id"])


@router.get("/{slug}/backlinks")
async def get_backlinks(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    return await list_backlinks(await get_db(), ctx.user, ctx.page["id"])


@router.patch("/{slug}/move")
async def move_page(
    slug: str,
    body: PageMoveRequest,
    ctx: PageAccess = Depends(page_dep("write")),
):
    await page_writes.move_page(await get_db(), ctx, body)
    return {"ok": True}


@router.delete("/{slug}")
async def delete_page(slug: str, ctx: PageAccess = Depends(page_dep("write"))):
    """Soft-delete a page and its whole subtree. They go to the trash as one
    item, which restores or purges together.

    Hard-deleting (purging) happens via DELETE /api/trash/{slug}, admin only.
    """
    db = await get_db()
    user = ctx.user
    page_id = ctx.page["id"]
    page_title = ctx.page["title"]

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

    return {"ok": True}
