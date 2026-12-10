import asyncio
import logging
import math
import secrets
import time
from dataclasses import dataclass
from fastapi import APIRouter, HTTPException, Response, Depends, Request
from app.schemas import LoginRequest, UserResponse
from datetime import datetime, timezone
from typing import Literal, Optional
from pydantic import BaseModel, Field
from app.auth import (
    LOGIN_PASSWORD,
    hash_password,
    verify_password_async,
    check_password_policy,
    end_session,
    hash_password_async,
    is_cookie_session,
    require_real_user,
    resolve_request_credentials,
    revoke_sessions,
    set_session_cookie,
)
from app.config import settings
from app.database import get_db, write_transaction
from app.services import mailer, mfa, password_setup, site_settings
from app.services.email_digest import newest_notification_id
from app.services.accounts import DISABLED_PASSWORD_HASH, DISPLAY_NAME_MAX_LEN, is_valid_email
from app.services.client_ip import client_ip

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Simple in-memory rate limiter for login: max 5 attempts per IP per 60 seconds.
# Memory is bounded: emptied buckets are dropped and, past _MAX_IPS, the
# oldest-touched entries are evicted so an IP-rotating attacker can't leak the
# dict linearly.
_login_attempts: dict[str, list[float]] = {}
_RATE_LIMIT_MAX = 5
_RATE_LIMIT_WINDOW = 60  # seconds
_MAX_IPS = 10_000

# Pre-computed bcrypt hash for the constant-time login path. Verifying
# against this when the username doesn't exist (or is a shell account with
# password_hash='!') keeps the wall-time of failed logins indistinguishable
# from successful ones, so an attacker can't enumerate usernames by timing.
_DUMMY_PASSWORD_HASH = hash_password("dummy-constant-time-guard")


# 密碼通過、還在等第二步的登入。只放在記憶體：重啟後使用者重新輸入密碼即可，
# 和 page_presence 一樣依賴單一 worker。cookie 只帶隨機 nonce，不是登入憑證。
MFA_CHALLENGE_TTL = 300  # seconds
MFA_MAX_FAILURES = 5
MFA_CHALLENGE_COOKIE = "mfa_pending"
_MFA_CHALLENGE_COOKIE_PATH = "/api/auth/login"
_MFA_CHALLENGE_EXPIRED = "MFA challenge expired"
_MFA_TOO_MANY_FAILURES = "Too many wrong codes. Please wait before trying again."
# 每次密碼正確都會發新的 challenge，只靠單一 challenge 的上限和每 IP 限流，
# 換 IP 重新登入就能無限猜下去，所以第二步的失敗以帳號跨 challenge 累計。
MFA_USER_MAX_FAILURES = 10
MFA_USER_LOCKOUT_WINDOW = 900  # seconds
_mfa_user_failures: dict[int, list[float]] = {}


@dataclass
class _MfaChallenge:
    user_id: int
    expires_at: float
    failures: int = 0


_mfa_challenges: dict[str, _MfaChallenge] = {}


def _start_mfa_challenge(user_id: int) -> str:
    now = mfa.now()
    for nonce in [n for n, c in _mfa_challenges.items() if c.expires_at <= now]:
        del _mfa_challenges[nonce]
    if len(_mfa_challenges) >= _MAX_IPS:
        for stale in list(_mfa_challenges)[: len(_mfa_challenges) - _MAX_IPS + 1]:
            del _mfa_challenges[stale]
    nonce = secrets.token_urlsafe(32)
    _mfa_challenges[nonce] = _MfaChallenge(user_id=user_id, expires_at=now + MFA_CHALLENGE_TTL)
    return nonce


def _recent_mfa_failures(user_id: int) -> list[float]:
    now = mfa.now()
    recent = [t for t in _mfa_user_failures.pop(user_id, []) if now - t < MFA_USER_LOCKOUT_WINDOW]
    if recent:
        _mfa_user_failures[user_id] = recent
    return recent


async def _login_response(db, user: dict) -> dict:
    return {
        "user": {
            "id": user["id"],
            "username": user["username"],
            "role": user["role"],
            "display_name": user["display_name"] or "",
            "email": user["email"] or "",
            # 和 /auth/me 一致，前端才能直接顯示綁定頁，不必先打到其他 API 收 403。
            "mfa_enrollment_required": await mfa.enrollment_required(db, user),
        },
    }


def _check_rate_limit(ip: str):
    now = time.monotonic()
    # pop+reinsert so insertion order tracks recency for the LRU eviction below.
    attempts = _login_attempts.pop(ip, [])
    pruned = [t for t in attempts if now - t < _RATE_LIMIT_WINDOW]
    if len(pruned) >= _RATE_LIMIT_MAX:
        _login_attempts[ip] = pruned
        retry_after = math.ceil(_RATE_LIMIT_WINDOW - (now - pruned[0]))
        raise HTTPException(
            status_code=429,
            detail="Too many login attempts. Please wait before trying again.",
            headers={"Retry-After": str(max(retry_after, 1))},
        )
    pruned.append(now)
    _login_attempts[ip] = pruned

    if len(_login_attempts) > _MAX_IPS:
        # Drop oldest-touched entries first; cheap one-shot loop only at the cap.
        for stale in list(_login_attempts)[: len(_login_attempts) - _MAX_IPS]:
            _login_attempts.pop(stale, None)


@router.post("/login")
async def login(body: LoginRequest, request: Request, response: Response):
    _check_rate_limit(client_ip(request))

    db = await get_db()
    # `is_active = 1` folds deactivated accounts into the same generic-failure
    # path as a wrong username, so login stays timing-safe and doesn't reveal
    # whether an account exists-but-suspended.
    rows = await db.execute_fetchall(
        "SELECT id, username, password_hash, role, display_name, email FROM users "
        "WHERE username = ? AND deleted_at IS NULL AND is_active = 1",
        (body.username,),
    )

    # 1. Local password path. Shell accounts (password_hash='!') always fail
    #    this check so bcrypt can't coincidentally accept an empty / short
    #    password; they must sign in via SSO or LDAP instead.
    user = None
    if rows and rows[0]["password_hash"] != DISABLED_PASSWORD_HASH:
        if await verify_password_async(body.password, rows[0]["password_hash"]):
            user = dict(rows[0])
    else:
        # Equalise wall-time against the username-not-found / SSO-only-user
        # paths so login latency doesn't enumerate usernames.
        await verify_password_async(body.password, _DUMMY_PASSWORD_HASH)

    # 2. LDAP fallback. The service is imported lazily so sites without LDAP
    #    never pay the `ldap3` import cost on every login attempt.
    if user is None and settings.LDAP_ENABLED:
        from app.services import ldap_auth
        try:
            lu = await ldap_auth.authenticate(body.username, body.password)
        except ldap_auth.LdapError as e:
            # Configuration/connectivity problem — log but still return 401
            # rather than 500 so a misconfigured LDAP doesn't reveal to the
            # world that LDAP is enabled.
            logger.error("LDAP login error: %s", e)
            lu = None
        if lu is not None:
            try:
                user = await ldap_auth.provision_ldap_user(db, lu)
            except ldap_auth.LdapError as e:
                # Takeover guard tripped (username collision with a local user).
                raise HTTPException(status_code=403, detail=str(e))

    if user is None:
        logger.warning(
            "login failed for user=%r ip=%s", body.username, client_ip(request)
        )
        # The in-memory counter resets on process restart, so add a fixed
        # latency cost on top of bcrypt to keep brute-force throughput low
        # even in restart-loop scenarios. Tiny enough that a real user
        # mistyping their password barely notices.
        await asyncio.sleep(0.5)
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if await mfa.is_enabled(db, user["id"]):
        logger.info("password ok, awaiting MFA user=%s", user["username"])
        response.set_cookie(
            key=MFA_CHALLENGE_COOKIE,
            value=_start_mfa_challenge(user["id"]),
            httponly=True,
            secure=settings.cookie_secure,
            samesite="strict",
            max_age=MFA_CHALLENGE_TTL,
            path=_MFA_CHALLENGE_COOKIE_PATH,
        )
        return {"mfa_required": True}

    logger.info("login ok user=%s role=%s", user["username"], user["role"])
    await set_session_cookie(response, user, LOGIN_PASSWORD)
    return await _login_response(db, user)


class MfaCodeRequest(BaseModel):
    code: str = Field(max_length=64)


@router.post("/login/mfa")
async def login_mfa(body: MfaCodeRequest, request: Request, response: Response):
    """登入第二步：輸入驗證器的 6 位數驗證碼或一組復原碼。"""
    _check_rate_limit(client_ip(request))

    nonce = request.cookies.get(MFA_CHALLENGE_COOKIE) or ""
    challenge = _mfa_challenges.get(nonce)
    if challenge is None or challenge.expires_at <= mfa.now():
        _mfa_challenges.pop(nonce, None)
        raise HTTPException(status_code=401, detail=_MFA_CHALLENGE_EXPIRED)

    db = await get_db()
    rows = await db.execute_fetchall(
        "SELECT id, username, role, display_name, email FROM users "
        "WHERE id = ? AND deleted_at IS NULL AND is_active = 1",
        (challenge.user_id,),
    )
    if not rows:
        _mfa_challenges.pop(nonce, None)
        raise HTTPException(status_code=401, detail=_MFA_CHALLENGE_EXPIRED)
    user = dict(rows[0])

    async with write_transaction(db):
        # 檢查、驗證、記錄失敗都在寫入鎖內：同時送出的猜測若在鎖外檢查，
        # 會全部趕在任何一次失敗被記下之前通過。
        failures = _recent_mfa_failures(user["id"])
        locked = len(failures) >= MFA_USER_MAX_FAILURES
        passed = not locked and await mfa.verify_second_factor(db, user["id"], body.code)
        if not locked and not passed:
            _mfa_user_failures.setdefault(user["id"], []).append(mfa.now())
    if locked:
        logger.warning("MFA locked user=%s ip=%s", user["username"], client_ip(request))
        retry_after = math.ceil(MFA_USER_LOCKOUT_WINDOW - (mfa.now() - failures[0]))
        raise HTTPException(
            status_code=429,
            detail=_MFA_TOO_MANY_FAILURES,
            headers={"Retry-After": str(max(retry_after, 1))},
        )
    if not passed:
        challenge.failures += 1
        logger.warning(
            "MFA code rejected user=%s ip=%s failures=%d",
            user["username"], client_ip(request), challenge.failures,
        )
        if challenge.failures >= MFA_MAX_FAILURES:
            _mfa_challenges.pop(nonce, None)
            raise HTTPException(status_code=401, detail=_MFA_CHALLENGE_EXPIRED)
        raise HTTPException(status_code=401, detail="Invalid code")

    _mfa_user_failures.pop(user["id"], None)
    _mfa_challenges.pop(nonce, None)
    response.delete_cookie(MFA_CHALLENGE_COOKIE, path=_MFA_CHALLENGE_COOKIE_PATH)
    logger.info("login ok (MFA) user=%s role=%s", user["username"], user["role"])
    await set_session_cookie(response, user, LOGIN_PASSWORD)
    return await _login_response(db, user)


@router.post("/logout")
async def logout(request: Request, response: Response):
    user = await resolve_request_credentials(request)
    if user is not None and user.get("session_id"):
        await end_session(user["session_id"])
    response.delete_cookie("token")
    return {"ok": True}


@router.get("/me", response_model=UserResponse)
async def me(request: Request, response: Response):
    # Always 401 when there's no real session, even with ANONYMOUS_READ on.
    # The frontend uses this 401 to detect "I'm a guest" vs "I'm logged in";
    # if /me silently returned the synthetic guest, the UI couldn't tell
    # the difference and would render the logged-in chrome.
    user = await resolve_request_credentials(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    # Sliding session: the SPA calls /me on every app load, so re-issuing the
    # cookie here means an active user is only logged out after
    # `session_days` without opening the wiki. Bearer / API-token callers are
    # left alone — they don't use the cookie.
    if is_cookie_session(request) and await site_settings.get_bool("session_auto_renew"):
        await set_session_cookie(response, user, user["login_method"])
    return user


# Bio is rendered on user profiles via the same markdown pipeline as pages,
# so no length cap is required for safety — it's just a UX guardrail to keep
# profiles from turning into walls of text. ~1000 chars fits a generous
# multi-paragraph self-intro while still rendering quickly.
BIO_MAX_LEN = 1000


class ProfileUpdateRequest(BaseModel):
    display_name: Optional[str] = Field(default=None, max_length=DISPLAY_NAME_MAX_LEN)
    email: Optional[str] = None
    bio: Optional[str] = None
    digest_frequency: Optional[Literal["off", "daily", "weekly"]] = None
    # The UI language the digest is written in.
    digest_language: Optional[Literal["en", "zh-TW", "ja", "ko"]] = None


_PROFILE_COLUMNS = (
    "id, username, role, display_name, email, bio, created_at, digest_frequency, digest_language"
)


@router.get("/profile")
async def get_profile(user=Depends(require_real_user)):
    db = await get_db()
    rows = await db.execute_fetchall(
        f"SELECT {_PROFILE_COLUMNS} FROM users WHERE id = ?",
        (user["id"],),
    )
    return dict(rows[0])


@router.put("/profile")
async def update_profile(body: ProfileUpdateRequest, user=Depends(require_real_user)):
    db = await get_db()
    updates = []
    values = []
    if body.display_name is not None:
        updates.append("display_name = ?")
        values.append(body.display_name)
    current = (await db.execute_fetchall(
        "SELECT email, digest_frequency FROM users WHERE id = ?", (user["id"],)
    ))[0]
    email_after = (current["email"] or "").strip()
    if body.email is not None:
        email = body.email.strip()
        if email and not is_valid_email(email):
            raise HTTPException(status_code=400, detail="A valid email is required")
        email_after = email
        if email.lower() != (current["email"] or "").lower():
            if email:
                taken = await db.execute_fetchall(
                    "SELECT 1 FROM users WHERE LOWER(email) = ? AND id != ? "
                    "AND deleted_at IS NULL",
                    (email.lower(), user["id"]),
                )
                if taken:
                    raise HTTPException(status_code=409, detail="Email is already in use")
            # A self-typed address is unverified, so SSO must not auto-link
            # an identity to this account by email (see services/oidc.py).
            updates.append("email_trusted = 0")
        updates.append("email = ?")
        values.append(email)
    if body.bio is not None:
        if len(body.bio) > BIO_MAX_LEN:
            raise HTTPException(
                status_code=400,
                detail=f"Bio must be {BIO_MAX_LEN} characters or fewer",
            )
        updates.append("bio = ?")
        values.append(body.bio)
    if body.digest_language is not None:
        updates.append("digest_language = ?")
        values.append(body.digest_language)
    frequency = body.digest_frequency
    # Only a change of frequency is checked: a client that re-sends the whole
    # profile with the current value must still be able to edit other fields
    # (e.g. after SMTP was removed from the server).
    unchanged = frequency is not None and frequency == current["digest_frequency"]
    if unchanged:
        frequency = None
    if frequency not in (None, "off"):
        if not mailer.email_enabled():
            raise HTTPException(
                status_code=400,
                detail="Email digests are unavailable: SMTP is not fully configured on this "
                       "server (it needs SMTP_HOST and a sender, SMTP_FROM or SMTP_USER). "
                       "Ask an admin to set it up.",
            )
        if not email_after:
            raise HTTPException(
                status_code=400,
                detail="Email digests need an email address: add one to your profile first.",
            )
    if not email_after and frequency is None and current["digest_frequency"] != "off":
        # Nowhere to send it, so a digest left on would only look active.
        frequency = "off"
    if frequency is not None:
        updates.append("digest_frequency = ?")
        values.append(frequency)
        if frequency != "off" and current["digest_frequency"] == "off":
            # Start from now: older notifications and the current period
            # are not part of the first digest.
            updates.append("digest_after_id = ?")
            values.append(await newest_notification_id(db, user["id"]))
            updates.append("digest_sent_at = ?")
            values.append(datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"))

    if not updates and not unchanged:
        raise HTTPException(status_code=400, detail="No fields to update")

    # Re-sending only the current frequency is a no-op, but still a 200:
    # PUT stays idempotent.
    if updates:
        values.append(user["id"])
        async with write_transaction(db):
            await db.execute(
                f"UPDATE users SET {', '.join(updates)} WHERE id = ?", values
            )

    rows = await db.execute_fetchall(
        f"SELECT {_PROFILE_COLUMNS} FROM users WHERE id = ?",
        (user["id"],),
    )
    return dict(rows[0])


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


@router.put("/password")
async def change_password(
    body: ChangePasswordRequest,
    request: Request,
    response: Response,
    user=Depends(require_real_user),
):
    await check_password_policy(body.new_password)

    db = await get_db()
    rows = await db.execute_fetchall(
        "SELECT password_hash FROM users WHERE id = ?", (user["id"],)
    )
    if not rows:
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    # SSO/LDAP-only accounts carry the sentinel hash '!'; bcrypt raises on
    # that value, which would surface as a 500. Block the path cleanly.
    if rows[0]["password_hash"] == DISABLED_PASSWORD_HASH:
        raise HTTPException(
            status_code=400,
            detail="This account is managed by SSO/LDAP; password cannot be changed here.",
        )
    if not await verify_password_async(body.old_password, rows[0]["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    new_hash = await hash_password_async(body.new_password)
    async with write_transaction(db):
        await db.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (new_hash, user["id"]),
        )
        # Kill every other session (e.g. one a thief is holding)...
        await revoke_sessions(db, user["id"])
    # ...but keep the browser that just changed the password signed in.
    if is_cookie_session(request):
        await set_session_cookie(response, user, user["login_method"])
    return {"ok": True}


class SetupPasswordRequest(BaseModel):
    token: str = Field(max_length=4096)
    password: str


@router.post("/setup-password")
async def setup_password(body: SetupPasswordRequest):
    """Set the first password of an invited account from an admin-issued
    one-time link (see services/password_setup.py). Unauthenticated: the
    token is the credential. Does not sign in; the client sends the invitee
    to the login page with the returned username."""
    invalid = HTTPException(
        status_code=400,
        detail="This setup link is invalid, has expired or has already been used. "
               "Ask an admin for a new one.",
    )
    db = await get_db()
    # Check the link before any bcrypt work, so junk tokens are cheap to refuse.
    claims = await password_setup.check(db, body.token)
    if claims is None:
        raise invalid
    await check_password_policy(body.password)
    new_hash = await hash_password_async(body.password)
    if not await password_setup.consume(db, claims, new_hash):
        raise invalid
    logger.info("password set from setup link user=%s", claims[1])
    return {"ok": True, "username": claims[1]}
