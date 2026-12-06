"""使用者自己管理 TOTP 兩步驟驗證：查看狀態、綁定、解除、重新產生復原碼。

只接受登入 session：API token 被偷時不能拿來關掉或換掉 MFA。
被強制綁定但還沒綁定的 session 也能呼叫這些路徑（見 auth.get_current_user）。
"""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.auth import is_cookie_session, require_real_user, revoke_sessions, set_session_cookie
from app.database import get_db, write_transaction
from app.services import mfa, site_settings

router = APIRouter(prefix="/api/auth/mfa", tags=["mfa"])


class MfaCode(BaseModel):
    code: str = Field(max_length=64)


async def require_session_user(user=Depends(require_real_user)):
    if user.get("token_scope") is not None:
        raise HTTPException(
            status_code=403, detail="API tokens cannot manage MFA; sign in as the user"
        )
    return user


async def _end_other_sessions(db, request: Request, response: Response, user: dict) -> None:
    """MFA 設定一變就讓其他裝置的 session 和 API token 失效，只留下目前這個瀏覽器。
    呼叫端要包在 write_transaction 裡。"""
    await revoke_sessions(db, user["id"])
    if is_cookie_session(request):
        await set_session_cookie(response, user, user["login_method"])


@router.get("")
async def mfa_status(user=Depends(require_session_user)):
    db = await get_db()
    return {
        "enabled": await mfa.is_enabled(db, user["id"]),
        "recovery_codes_remaining": await mfa.recovery_codes_remaining(db, user["id"]),
        "required": await mfa.required_for_role(user["role"]),
    }


@router.post("/setup")
async def start_setup(user=Depends(require_session_user)):
    db = await get_db()
    async with write_transaction(db):
        if await mfa.is_enabled(db, user["id"]):
            raise HTTPException(status_code=409, detail="MFA is already enabled")
        secret = await mfa.start_setup(db, user["id"])
    issuer = (await site_settings.read_all())["site_name"]
    return {
        "secret": secret,
        "otpauth_uri": mfa.provisioning_uri(secret, user["username"], issuer),
    }


@router.post("/enable")
async def enable(
    body: MfaCode, request: Request, response: Response, user=Depends(require_session_user)
):
    db = await get_db()
    async with write_transaction(db):
        codes = await mfa.confirm_setup(db, user["id"], body.code)
        if codes is not None:
            await _end_other_sessions(db, request, response, user)
    if codes is None:
        raise HTTPException(status_code=400, detail="Invalid code")
    return {"recovery_codes": codes}


@router.post("/disable")
async def disable(
    body: MfaCode, request: Request, response: Response, user=Depends(require_session_user)
):
    if await mfa.required_for_role(user["role"]):
        raise HTTPException(status_code=403, detail="MFA is required for your account")
    db = await get_db()
    async with write_transaction(db):
        passed = await mfa.verify_second_factor(db, user["id"], body.code)
        if passed:
            await mfa.remove(db, user["id"])
            await _end_other_sessions(db, request, response, user)
    if not passed:
        raise HTTPException(status_code=400, detail="Invalid code")
    return {"ok": True}


@router.post("/recovery-codes")
async def regenerate_recovery_codes(
    body: MfaCode, request: Request, response: Response, user=Depends(require_session_user)
):
    db = await get_db()
    async with write_transaction(db):
        passed = await mfa.verify_second_factor(db, user["id"], body.code)
        if passed:
            codes = await mfa.replace_recovery_codes(db, user["id"])
            await _end_other_sessions(db, request, response, user)
    if not passed:
        raise HTTPException(status_code=400, detail="Invalid code")
    return {"recovery_codes": codes}
