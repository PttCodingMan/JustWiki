from fastapi import APIRouter, Depends
from app.auth import get_current_user, require_real_user
from app.database import get_db
from app.services.acl import (
    PageAccess,
    list_readable_page_ids,
    page_dep,
)
from app.services.page_tags import add_page_tag, list_page_tags, remove_page_tag

router = APIRouter(prefix="/api", tags=["tags"])


@router.get("/tags")
async def list_tags(user=Depends(get_current_user)):
    db = await get_db()
    # Filter tag counts by readability so the global tag list doesn't leak
    # how many private pages carry each tag (e.g. `confidential`, `legal`).
    # Admins (and admin-bypass) read everything.
    readable = await list_readable_page_ids(db, user)
    if not readable:
        # No readable pages → every count would be 0; still return tag names
        # if any have at least one live page (admin only path is above, so
        # for a viewer with no readable pages we just return an empty list).
        return []

    placeholders = ",".join("?" * len(readable))
    rows = await db.execute_fetchall(
        f"""SELECT t.id, t.name, COUNT(p.id) as page_count
           FROM tags t
           LEFT JOIN page_tags pt ON pt.tag_id = t.id
           LEFT JOIN pages p
                  ON p.id = pt.page_id
                 AND p.deleted_at IS NULL
                 AND p.id IN ({placeholders})
           GROUP BY t.id, t.name
           HAVING COUNT(p.id) > 0
           ORDER BY t.name""",
        list(readable),
    )
    return [dict(r) for r in rows]


@router.get("/pages/{slug}/tags")
async def get_page_tags(slug: str, ctx: PageAccess = Depends(page_dep("read"))):
    return await list_page_tags(await get_db(), ctx.page["id"])


@router.post("/pages/{slug}/tags")
async def add_tag_to_page(
    slug: str,
    body: dict,
    # `require_real_user` first so anonymous gets a clean 401 instead of the
    # 403/404 page_dep would emit. Tagging is treated as a personal-write
    # action: even if a guest could read the page, they can't graffiti it.
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await add_page_tag(await get_db(), ctx.page["id"], body.get("name", ""))


@router.delete("/pages/{slug}/tags/{tag_name}")
async def remove_tag_from_page(
    slug: str,
    tag_name: str,
    _real=Depends(require_real_user),
    ctx: PageAccess = Depends(page_dep("write")),
):
    await remove_page_tag(await get_db(), ctx.page["id"], tag_name)
    return {"ok": True}
