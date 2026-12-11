import asyncio
import hashlib
import secrets
import time
from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException, status, Request, Response
import jwt
import bcrypt

from app.config import settings
from app.database import get_db, write_transaction
from app.services import mfa, site_settings

ALGORITHM = "HS256"
TOKEN_EXPIRE_HOURS = 24

# Personal API tokens use a fixed prefix so the auth path can branch on
# token shape alone — no need to probe the DB for every request. 32 random
# bytes (urlsafe-base64, ≈43 chars) give >128 bits of entropy, which is
# comfortably larger than the HMAC secret for a forged JWT.
API_TOKEN_PREFIX = "jwk_"
API_TOKEN_DISPLAY_PREFIX_LEN = 12  # "jwk_" + 8 chars shown in the UI

# Synthetic id for the guest user produced when ANONYMOUS_READ is on and
# the request carries no valid credentials. The users table starts at 1
# (AUTOINCREMENT), so 0 cannot collide with any real account.
ANONYMOUS_USER_ID = 0

# Session JWT 的 `login` claim：密碼（含 LDAP）登入的 session 受強制 MFA 管制，
# SSO 登入交給 IdP 自己的 MFA。舊版發出、沒有這個 claim 的 session 視為密碼登入。
LOGIN_PASSWORD = "password"
LOGIN_SSO = "sso"

# 被強制綁定 MFA、但還沒綁定的 session 只能呼叫這些路徑（/me 與登出不經過 get_current_user）。
_MFA_ENROLLMENT_PATH = "/api/auth/mfa"


def anonymous_user() -> dict:
    """Synthetic viewer used when ANONYMOUS_READ=true and creds are absent.

    Carries the `anonymous=True` flag so write endpoints can reject it via
    `require_real_user` and the ACL layer can short-circuit cheaply.
    """
    return {
        "id": ANONYMOUS_USER_ID,
        "username": "guest",
        "role": "viewer",
        "display_name": "Guest",
        "email": "",
        "anonymous": True,
    }


def hash_api_token(token: str) -> str:
    """Return the canonical hash we store in api_tokens.token_hash.

    Plain SHA-256 is fine here: the input is already 32 bytes of
    cryptographic randomness, so a slow KDF would only add latency without
    raising the bar for an attacker who's already stolen the DB.
    """
    return hashlib.sha256(token.encode()).hexdigest()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


# bcrypt only looks at the first 72 bytes, and bcrypt>=5 raises ValueError on
# anything longer instead of silently truncating.
BCRYPT_MAX_BYTES = 72


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except ValueError:
        # Over-long password or malformed hash: a failed login, not a 500.
        return False


# bcrypt is intentionally slow (~100-500ms). Async handlers must use these
# wrappers so a login doesn't block the entire event loop. The sync versions
# above are kept for startup code (ensure_admin_exists) and test fixtures.
async def hash_password_async(password: str) -> str:
    return await asyncio.to_thread(hash_password, password)


async def verify_password_async(password: str, hashed: str) -> bool:
    return await asyncio.to_thread(verify_password, password, hashed)


def create_token(
    user_id: int,
    username: str,
    role: str,
    max_age: int | None = None,
    session_gen: int = 0,
    login_method: str = LOGIN_PASSWORD,
    session_id: str | None = None,
) -> str:
    """Issue a session JWT. `max_age` (seconds) defaults to TOKEN_EXPIRE_HOURS;
    login routes go through `set_session_cookie`, which passes the
    admin-configured value from site settings.

    The `gen` claim is the user's session generation at minting time;
    `revoke_sessions` bumps it, which invalidates every token issued before a
    password change / reset / suspension. The `sid` claim names the browser
    session: a new one when `session_id` is None, the same one when a session
    is renewed, so `end_session` can revoke every token it was issued."""
    if max_age is None:
        max_age = TOKEN_EXPIRE_HOURS * 3600
    now = datetime.now(timezone.utc)
    expire = now + timedelta(seconds=max_age)
    payload = {
        "sub": str(user_id),
        "username": username,
        "role": role,
        "gen": session_gen,
        "login": login_method,
        "sid": session_id or secrets.token_urlsafe(16),
        "iat": int(now.timestamp()),
        "exp": expire,
    }
    return jwt.encode(payload, settings.SECRET_KEY.get_secret_value(), algorithm=ALGORITHM)


async def set_session_cookie(response: Response, user: dict, login_method: str) -> None:
    """Issue a fresh session JWT for `user` and set it as the `token` cookie.

    The JWT exp and the cookie max_age both follow the admin-configured
    session length so they always expire together. A `user` resolved from a
    session JWT carries its `session_id`, so renewing that session keeps it;
    a `user` loaded at sign-in has none and starts a new session.
    """
    max_age = await site_settings.get_session_max_age()
    db = await get_db()
    rows = await db.execute_fetchall("SELECT session_gen FROM users WHERE id = ?", (user["id"],))
    token = create_token(
        user["id"],
        user["username"],
        user["role"],
        max_age=max_age,
        session_gen=rows[0]["session_gen"],
        login_method=login_method,
        session_id=user.get("session_id"),
    )
    response.set_cookie(
        key="token",
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=max_age,
    )


def is_cookie_session(request: Request) -> bool:
    """True when the request authenticates via the session cookie (not a
    Bearer header or a personal API token stored in the cookie)."""
    auth_header = request.headers.get("Authorization") or ""
    if auth_header.startswith("Bearer "):
        return False
    token = request.cookies.get("token")
    return bool(token) and not token.startswith(API_TOKEN_PREFIX)


def _single_session_cookie(request: Request) -> str | None:
    """The `token` cookie, or None when the request carries more than one.

    A sibling subdomain (or a plain-HTTP page) can set a `token` cookie for
    the parent domain next to ours. Starlette keeps the last of duplicate
    names, which may be the planted one, so a request with two is refused
    rather than signed in as whoever planted it."""
    names = [part.split("=", 1)[0].strip() for part in request.headers.get("cookie", "").split(";")]
    if names.count("token") > 1:
        return None
    return request.cookies.get("token")


async def revoke_sessions(db, user_id: int) -> None:
    """Invalidate every session JWT and API token issued to `user_id` so far.

    Bumps `users.session_gen`; session JWTs minted under an older generation
    are rejected, whenever in the current second they were issued. A session
    issued afterwards (e.g. the fresh cookie handed to the browser that just
    changed its password) carries the new generation. API tokens are revoked
    too: one minted from a stolen session must not outlive the password
    change, reset or suspension meant to end it. Call inside a write
    transaction.
    """
    await db.execute("UPDATE users SET session_gen = session_gen + 1 WHERE id = ?", (user_id,))
    await db.execute(
        "UPDATE api_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
        (user_id,),
    )


async def end_session(session_id: str) -> None:
    """Revoke every JWT issued to the session `session_id` (sign-out)."""
    now = int(time.time())
    # 管理員之後可能縮短 session 長度，但已發出的 JWT 保留原本的 exp，所以用設定的上限，
    # 確保這列比這個 session 發過的任何 JWT 都晚過期
    _, _, longest_days = site_settings.INT_SETTINGS["session_days"]
    expires_at = now + longest_days * 86400
    db = await get_db()
    async with write_transaction(db):
        await db.execute("DELETE FROM revoked_sessions WHERE expires_at < ?", (now,))
        await db.execute(
            "INSERT OR REPLACE INTO revoked_sessions (session_id, expires_at) VALUES (?, ?)",
            (session_id, expires_at),
        )


async def check_password_policy(password: str) -> None:
    """Raise 400 if `password` is shorter than the admin-configured minimum
    or longer than bcrypt can hash."""
    min_len = await site_settings.get_int("password_min_length")
    if len(password) < min_len:
        raise HTTPException(
            status_code=400,
            detail=f"Password must be at least {min_len} characters",
        )
    if len(password.encode()) > BCRYPT_MAX_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"Password must be at most {BCRYPT_MAX_BYTES} bytes",
        )


def api_token_role(owner_role: str, root_page_id: int | None) -> str:
    """token 實際使用的角色。限定子樹的 token 不具 admin 身分：很多檢查遇到 admin
    直接放行，會繞過子樹限制，所以改用 editor 照 ACL 判斷。"""
    if root_page_id is not None and owner_role == "admin":
        return "editor"
    return owner_role


_LAST_USED_REFRESH_SECONDS = 60


async def _resolve_api_token(token: str) -> dict | None:
    """Look up a personal API token and return the owning user dict, or None.

    Bumps `last_used` on hit, at most once a minute. Rejects tokens that are revoked or past their
    `expires_at`; both paths simply return None so the caller emits a single
    generic 401 rather than leaking token state.
    """
    db = await get_db()
    rows = await db.execute_fetchall(
        """SELECT t.id, t.expires_at, t.revoked_at, t.scope, t.root_page_id,
                  u.id AS user_id, u.username, u.role, u.display_name, u.email,
                  u.deleted_at, u.is_active,
                  (t.last_used IS NULL OR t.last_used < datetime('now', ?)) AS last_used_stale
           FROM api_tokens t
           JOIN users u ON u.id = t.user_id
           WHERE t.token_hash = ?""",
        (f"-{_LAST_USED_REFRESH_SECONDS} seconds", hash_api_token(token)),
    )
    if not rows:
        return None
    row = dict(rows[0])
    # A deactivated or deleted owner invalidates the token immediately.
    if row["deleted_at"] is not None or row["revoked_at"] is not None or not row["is_active"]:
        return None
    if row["expires_at"] is not None:
        # SQLite stores these as strings; parse tolerantly so 'YYYY-MM-DD HH:MM:SS'
        # and ISO8601 both round-trip. A naive datetime is interpreted as UTC,
        # matching how create-token writes it below.
        try:
            exp = datetime.fromisoformat(str(row["expires_at"]).replace(" ", "T"))
        except ValueError:
            exp = None
        if exp is not None:
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp <= datetime.now(timezone.utc):
                return None

    # 每個請求都寫一次會拿全域寫入鎖並 commit，輪詢或 MCP 的連續讀取全被拖慢；
    # last_used 只用來看 token 最近有沒有在用，一分鐘的精度就夠
    if row["last_used_stale"]:
        async with write_transaction(db):
            await db.execute(
                "UPDATE api_tokens SET last_used = CURRENT_TIMESTAMP WHERE id = ?",
                (row["id"],),
            )

    return {
        "id": row["user_id"],
        "username": row["username"],
        "role": api_token_role(row["role"], row["root_page_id"]),
        "display_name": row["display_name"],
        "email": row["email"],
        "token_scope": row["scope"],
        "token_root_page_id": row["root_page_id"],
    }


async def resolve_request_credentials(request: Request) -> dict | None:
    """Decode whichever credential the request carries, or return None.

    Recognises personal API tokens (prefixed with `jwk_`) and JWT session
    tokens, read from `Authorization: Bearer` first and falling back to the
    `token` cookie. API tokens are only accepted from the header: the cookie
    is reserved for session JWTs, so checks such as "API tokens cannot mint
    API tokens" only need to look at the header. Returns the resolved user
    dict on success and None on any failure (no token, invalid token,
    missing user). The caller decides whether to raise 401 or treat it as
    anonymous.
    """
    token = None
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header[7:]
        if token.startswith(API_TOKEN_PREFIX):
            return await _resolve_api_token(token)
    if not token:
        token = _single_session_cookie(request)
    if not token or token.startswith(API_TOKEN_PREFIX):
        return None

    try:
        payload = jwt.decode(token, settings.SECRET_KEY.get_secret_value(), algorithms=[ALGORITHM])
        user_id = int(payload["sub"])
        username = payload["username"]
        session_gen = int(payload.get("gen", 0))
        login_method = payload.get("login", LOGIN_PASSWORD)
        session_id = str(payload["sid"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None

    db = await get_db()
    row = await db.execute_fetchall(
        "SELECT id, username, role, display_name, email, session_gen, "
        "EXISTS (SELECT 1 FROM revoked_sessions WHERE session_id = ?) AS signed_out "
        "FROM users WHERE id = ? AND deleted_at IS NULL AND is_active = 1",
        (session_id, user_id),
    )
    if not row:
        return None
    user = dict(row[0])
    # Sessions issued before the last password change / revocation are dead.
    if user.pop("session_gen") != session_gen:
        return None
    if user.pop("signed_out"):
        return None
    # A restore rolls the id counter back, so a later account can get the id
    # of one that only existed after the backup: the id alone doesn't prove
    # the token belongs to this account.
    if user["username"] != username:
        return None
    user["login_method"] = login_method
    user["session_id"] = session_id
    user["mfa_enrollment_required"] = login_method != LOGIN_SSO and await mfa.enrollment_required(
        db, user
    )
    return user


def _is_mfa_enrollment_path(request: Request) -> bool:
    path = request.url.path.rstrip("/")
    return path == _MFA_ENROLLMENT_PATH or path.startswith(_MFA_ENROLLMENT_PATH + "/")


_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


async def get_current_user(request: Request):
    user = await resolve_request_credentials(request)
    if user is not None:
        if user.get("mfa_enrollment_required") and not _is_mfa_enrollment_path(request):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="MFA enrollment required",
            )
        if user.get("token_scope") == "read" and request.method not in _SAFE_METHODS:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This API token is read-only",
            )
        return user
    # When ANONYMOUS_READ is on, fall through to a synthetic guest viewer
    # rather than 401. ACL caps viewers at `read` and write/admin endpoints
    # use `require_real_user` / `require_admin` to reject the guest, so this
    # opens reads without affecting writes.
    if settings.ANONYMOUS_READ:
        return anonymous_user()
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
    )


async def get_optional_user(request: Request) -> dict | None:
    """Same credential resolution as `get_current_user` but returns None
    instead of raising on missing/invalid credentials. Use for endpoints
    that serve both authenticated and anonymous traffic (e.g. media
    files referenced by public pages)."""
    user = await resolve_request_credentials(request)
    # 還沒完成強制綁定的 session 只當訪客看待。
    if user is not None and user.get("mfa_enrollment_required"):
        return None
    return user


async def require_real_user(user=Depends(get_current_user)):
    """Reject the synthetic anonymous user.

    Use on endpoints that don't go through ACL (bookmarks, comments POST,
    tokens, notifications, watch, profile, password). ACL-gated writes
    don't need this — viewer cap turns them into 403 automatically.
    """
    if user.get("anonymous"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Login required",
        )
    return user


async def require_admin(user=Depends(get_current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin required")
    return user


async def ensure_admin_exists():
    db = await get_db()
    rows = await db.execute_fetchall("SELECT id FROM users WHERE role = 'admin'")
    if not rows:
        pw_hash = hash_password(settings.ADMIN_PASS.get_secret_value())
        await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')",
            (settings.ADMIN_USER, pw_hash),
        )
        await db.commit()
