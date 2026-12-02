"""Unsubscribe from email digests through the signed link in each digest.

No login: the link is the credential. The same endpoint serves the
unsubscribe page's button and RFC 8058 one-click POSTs from mail clients,
which send `List-Unsubscribe=One-Click` as a form body we don't need.
"""
from fastapi import APIRouter, HTTPException

from app.database import get_db, write_transaction
from app.services.email_digest import read_unsubscribe_token

router = APIRouter(prefix="/api/digest", tags=["digest"])


@router.post("/unsubscribe")
async def unsubscribe(token: str):
    user_id = read_unsubscribe_token(token)
    if user_id is None:
        raise HTTPException(status_code=400, detail="Invalid unsubscribe link")
    db = await get_db()
    async with write_transaction(db):
        await db.execute(
            "UPDATE users SET digest_frequency = 'off' WHERE id = ?", (user_id,)
        )
    return {"unsubscribed": True}
