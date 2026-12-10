from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from app.database import get_db
from app.services.acl import PageAccess, page_dep
from app.services import page_writes
from app.services.page_queries import diff_page_versions, fetch_page_version, list_page_versions


class RevertRequest(BaseModel):
    base_version: int | None = None  # for optimistic locking, mirrors PUT /pages/{slug}

router = APIRouter(prefix="/api/pages", tags=["versions"])


@router.get("/{slug}/versions")
async def list_versions(
    slug: str,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    ctx: PageAccess = Depends(page_dep("read")),
):
    return await list_page_versions(await get_db(), ctx.page["id"], page, per_page)


@router.get("/{slug}/versions/{num}")
async def get_version(slug: str, num: int, ctx: PageAccess = Depends(page_dep("read"))):
    return await fetch_page_version(await get_db(), ctx.page["id"], num)


@router.get("/{slug}/diff")
async def diff_versions(
    slug: str,
    v1: int = Query(..., description="Older version number"),
    v2: int = Query(..., description="Newer version number"),
    ctx: PageAccess = Depends(page_dep("read")),
):
    return await diff_page_versions(await get_db(), ctx.page, v1, v2)


@router.post("/{slug}/revert/{num}")
async def revert_to_version(
    slug: str,
    num: int,
    body: RevertRequest = RevertRequest(),
    ctx: PageAccess = Depends(page_dep("write")),
):
    return await page_writes.revert_page(await get_db(), ctx, num, body.base_version)
