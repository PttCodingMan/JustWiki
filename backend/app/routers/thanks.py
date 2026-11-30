"""頁面道謝：向作者道謝、收回、讀取自己的摘要。

各種呼叫者拿到什麼，見 services/page_thanks.py。
"""
from fastapi import APIRouter, Depends, HTTPException, Request

from app.auth import API_TOKEN_PREFIX, get_current_user, require_real_user
from app.database import get_db, write_transaction
from app.services.acl import PageAccess, page_dep
from app.services.notifications import notify_page_thanked, withdraw_thanks_notification
from app.services.page_thanks import get_page_thanks

router = APIRouter(tags=["thanks"], dependencies=[Depends(require_real_user)])


def _reject_api_token(request: Request) -> None:
    # 道謝是人的動作，不讓 API token 代謝。require_real_user 只擋匿名訪客，
    # write scope 的 token 仍是真實使用者，所以另外擋。token 只會從
    # Authorization header 帶進來（見 auth.resolve_request_credentials），看 header 就夠。
    if request.headers.get("Authorization", "").startswith(f"Bearer {API_TOKEN_PREFIX}"):
        raise HTTPException(status_code=403, detail="Thanks must be given while signed in")


@router.get("/api/pages/{slug}/thanks")
async def get_thanks(ctx: PageAccess = Depends(page_dep("read"))):
    return await get_page_thanks(await get_db(), ctx.page, ctx.user)


@router.post("/api/pages/{slug}/thanks", dependencies=[Depends(_reject_api_token)])
async def thank_page(ctx: PageAccess = Depends(page_dep("read"))):
    page, user = ctx.page, ctx.user
    if page["created_by"] is None:
        raise HTTPException(status_code=400, detail="This page has no author to thank")
    if page["created_by"] == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot thank yourself")

    db = await get_db()
    async with write_transaction(db):
        cursor = await db.execute(
            "INSERT OR IGNORE INTO page_thanks (user_id, page_id, page_version) VALUES (?, ?, ?)",
            (user["id"], page["id"], page["version"]),
        )
        if cursor.rowcount:
            await notify_page_thanked(db, page, user)
    return {"ok": True}


@router.delete("/api/pages/{slug}/thanks", dependencies=[Depends(_reject_api_token)])
async def withdraw_thanks(slug: str, user=Depends(get_current_user)):
    db = await get_db()
    # 不檢查 deleted_at 與 ACL：收回自己的道謝永遠安全，
    # 頁面進垃圾桶或權限改變後也要能收回。
    rows = await db.execute_fetchall("SELECT id FROM pages WHERE slug = ?", (slug,))
    # 沒經過 ACL，所以查不到的頁面也回成功，避免有人藉回應差異探測受保護頁面是否存在。
    if not rows:
        return {"ok": True}
    page_id = rows[0]["id"]

    async with write_transaction(db):
        await db.execute(
            "DELETE FROM page_thanks WHERE user_id = ? AND page_id = ?",
            (user["id"], page_id),
        )
        await withdraw_thanks_notification(db, page_id, user["id"])
    return {"ok": True}
