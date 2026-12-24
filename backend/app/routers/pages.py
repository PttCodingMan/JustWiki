import asyncio
import hashlib
import random
import time
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from app.config import settings
from app.schemas import PageCreate, PageUpdate, PageResponse, PageListResponse, PageMoveRequest
from app.auth import get_current_user
from app.database import fetch_large, get_db, write_transaction
from app.services.acl import (
    PageAccess,
    build_id_clause,
    list_readable_page_ids,
    page_dep,
)
from app.services.page_review import get_page_review
from app.services.page_thanks import get_page_thanks
from app.services.page_queries import fetch_page_detail, list_backlinks, list_child_pages
from app.services.page_tags import names_by_page
from app.services import blog, page_redirect, page_writes

router = APIRouter(prefix="/api/pages", tags=["pages"])

# 目錄樹和關係圖要在 event loop 上處理整個 wiki 的頁面，幾千頁時一次就佔掉幾十毫秒；
# 一次只做一個，同時進行的讀頁才不必排在好幾個後面
_whole_wiki_lock = asyncio.Lock()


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
    tags = await names_by_page(db, [p["id"] for p in pages])
    for p in pages:
        p["tags"] = tags.get(p["id"], [])
    return {"pages": pages, "total": total, "page": page, "per_page": per_page}


def _build_tree(rows: list[list], readable) -> list[dict]:
    # 在 Python 用集合過濾：把幾千個 id 經 json_each 交給 SQLite 比對，比整張表掃一遍還慢
    all_pages = [
        {
            "id": page_id,
            "slug": slug,
            "title": title,
            "parent_id": parent_id,
            "sort_order": sort_order,
            "is_blog": bool(is_blog),
        }
        for page_id, slug, title, parent_id, sort_order, is_blog in rows
        if page_id in readable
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

    return build_tree(None)


@router.get("/tree")
async def page_tree(user=Depends(get_current_user)):
    db = await get_db()
    readable = await list_readable_page_ids(db, user)
    async with _whole_wiki_lock:
        rows = await fetch_large(
            db, "id, slug, title, parent_id, sort_order, is_blog",
            "SELECT id, slug, title, parent_id, sort_order, is_blog FROM pages "
            "WHERE deleted_at IS NULL ORDER BY sort_order, title",
        )
        # 樹裡只有 JSON 原生型別；跳過 FastAPI 逐個節點的 jsonable_encoder，幾千頁時它佔掉大半時間
        return JSONResponse(_build_tree(rows, readable))


def _build_graph(rows: list[list], backlinks: list[list], readable) -> dict:
    pages = [
        {"id": page_id, "slug": slug, "title": title, "parent_id": parent_id}
        for page_id, slug, title, parent_id in rows
        if page_id in readable
    ]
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

    links = [
        {"source": source, "target": target, "type": "wikilink"}
        for source, target in backlinks
        if source in visible_ids and target in visible_ids
    ]
    # Hierarchy edges (parent → child) so the graph reflects nesting, not just
    # explicit wikilinks. Frontend renders these differently from wikilinks.
    for p in pages:
        if p["parent_id"] is not None and p["parent_id"] in visible_ids:
            links.append(
                {"source": p["parent_id"], "target": p["id"], "type": "hierarchy"}
            )

    return {"nodes": nodes, "links": links}


@router.get("/graph")
async def page_graph(user=Depends(get_current_user)):
    db = await get_db()
    readable = await list_readable_page_ids(db, user)
    async with _whole_wiki_lock:
        rows = await fetch_large(
            db, "id, slug, title, parent_id",
            "SELECT id, slug, title, parent_id FROM pages WHERE deleted_at IS NULL",
        )
        backlinks = await fetch_large(
            db, "source_page_id, target_page_id", "SELECT source_page_id, target_page_id FROM backlinks"
        )
        # 只有 JSON 原生型別，和 page_tree 一樣跳過 jsonable_encoder
        return JSONResponse(_build_graph(rows, backlinks, readable))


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
    page.update(await blog.page_details(db, user, page))
    return page


@router.put("/{slug}", response_model=PageResponse)
async def update_page(
    slug: str, body: PageUpdate, ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_writes.update_page(await get_db(), ctx, body)


@router.get("/{slug}/posts")
async def list_posts(
    slug: str,
    page: int = Query(1, ge=1),
    per_page: int = Query(blog.POSTS_PER_PAGE, ge=1, le=100),
    tag: str | None = None,
    year: int | None = Query(None, ge=1, le=9999),
    ctx: PageAccess = Depends(page_dep("read")),
):
    db = await get_db()
    st, listing = await blog.require_listing(db, slug)
    return await blog.list_posts(db, ctx.user, st, listing, page, per_page, tag, year)


# 不需登入：feed 閱讀器不會帶 cookie，內容只有公開頁面
@router.get("/{slug}/feed.xml")
async def blog_feed(slug: str):
    db = await get_db()
    st, blog_page = await blog.require_blog(db, slug)
    body = await blog.feed(db, st, blog_page, settings.PUBLIC_BASE_URL.rstrip("/") + "/")
    if body is None:
        raise HTTPException(status_code=404, detail="Blog not found")
    return Response(body, media_type="application/atom+xml; charset=utf-8")


class AliasBody(BaseModel):
    path: str = Field(max_length=1000)


def _alias_error(exc: page_redirect.AliasError) -> HTTPException:
    return HTTPException(
        status_code=409 if exc.code == "alias_taken" else 400, detail={"code": exc.code, "message": ""}
    )


@router.get("/{slug}/aliases")
async def list_page_aliases(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    return [{"path": path} for path in await page_redirect.list_aliases(await get_db(), ctx.page["id"])]


# 別名讓頁面多一個網址，和公開分享一樣是管理層級的決定
@router.post("/{slug}/aliases", status_code=201)
async def add_page_alias(slug: str, body: AliasBody, ctx: PageAccess = Depends(page_dep("manage"))):
    db = await get_db()
    try:
        async with write_transaction(db):
            path = await page_redirect.add_alias(db, ctx.page["id"], body.path)
    except page_redirect.AliasError as exc:
        raise _alias_error(exc)
    return {"path": path}


@router.delete("/{slug}/aliases", status_code=204)
async def remove_page_alias(slug: str, path: str, ctx: PageAccess = Depends(page_dep("manage"))):
    db = await get_db()
    async with write_transaction(db):
        removed = await page_redirect.remove_alias(db, ctx.page["id"], path)
    if not removed:
        raise HTTPException(status_code=404, detail="Alias not found")
    return Response(status_code=204)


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
    await page_writes.delete_page(await get_db(), ctx)
    return {"ok": True}
