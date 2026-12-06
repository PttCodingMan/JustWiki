"""One-time "set your password" links for invited accounts.

An invite creates a user with the disabled password hash, which only SSO can
sign in to. When the site has no SSO (or no SMTP to tell the invitee
anything), the admin hands the invitee a setup link instead; the invitee
picks a password on it and signs in normally.

The link carries a signed token, so there is no table to migrate:

* It is signed with a key derived from SECRET_KEY and carries its own
  audience, so it can never pass as a session JWT and a session JWT can
  never pass as it.
* It names the user id, username and session generation it was issued for.
  An admin reset, deactivation or deletion (all of which bump the
  generation or hide the row) kills it.
* It is single-use because it only works while the account still has the
  disabled password hash: `consume` sets the password with a guarded UPDATE,
  so the first use wins and every later use (of this or any other link for
  the same account) finds no row to update.
* It expires after `SETUP_LINK_HOURS`.

Only admin endpoints ever return a link.
"""
from datetime import datetime, timedelta, timezone

import jwt

from app.config import settings
from app.database import write_transaction
from app.services.accounts import DISABLED_PASSWORD_HASH

SETUP_LINK_HOURS = 72
SETUP_PATH = "/setup-password"
_AUDIENCE = "justwiki:password-setup"
_ALGORITHM = "HS256"


def _key() -> str:
    return settings.SECRET_KEY.get_secret_value() + "|password-setup"


async def issue(db, user_id: int) -> dict | None:
    """Return ``{setup_path, setup_expires_at}`` for a live, active account
    that has no password yet, or None when the account doesn't qualify."""
    rows = await db.execute_fetchall(
        """SELECT username, session_gen FROM users
           WHERE id = ? AND password_hash = ? AND is_active = 1 AND deleted_at IS NULL""",
        (user_id, DISABLED_PASSWORD_HASH),
    )
    if not rows:
        return None
    expires = datetime.now(timezone.utc) + timedelta(hours=SETUP_LINK_HOURS)
    token = jwt.encode(
        {
            "sub": str(user_id),
            "username": rows[0]["username"],
            "gen": rows[0]["session_gen"],
            "aud": _AUDIENCE,
            "exp": expires,
        },
        _key(),
        algorithm=_ALGORITHM,
    )
    # The token rides in the fragment so it never reaches server logs or a
    # Referer header.
    return {
        "setup_path": f"{SETUP_PATH}#token={token}",
        "setup_expires_at": expires.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _decode(token: str) -> tuple[int, str, int] | None:
    try:
        payload = jwt.decode(
            token, _key(), algorithms=[_ALGORITHM], audience=_AUDIENCE,
            options={"require": ["exp", "aud", "sub"]},
        )
        return int(payload["sub"]), str(payload["username"]), int(payload["gen"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None


async def check(db, token: str) -> tuple[int, str, int] | None:
    """The claims of a link that is still usable, or None.

    Cheap (no bcrypt), so the unauthenticated endpoint calls it before
    hashing anything: junk or spent tokens must not cost a hash each.
    """
    claims = _decode(token)
    if claims is None:
        return None
    user_id, username, gen = claims
    rows = await db.execute_fetchall(
        """SELECT 1 FROM users
           WHERE id = ? AND username = ? AND session_gen = ? AND password_hash = ?
             AND is_active = 1 AND deleted_at IS NULL""",
        (user_id, username, gen, DISABLED_PASSWORD_HASH),
    )
    return claims if rows else None


async def consume(db, claims: tuple[int, str, int], password_hash: str) -> bool:
    """Set the password for ``claims`` (from `check`). False when the link
    was used, or the account changed, since it was checked."""
    user_id, username, gen = claims
    async with write_transaction(db):
        cursor = await db.execute(
            """UPDATE users SET password_hash = ?
               WHERE id = ? AND username = ? AND session_gen = ? AND password_hash = ?
                 AND is_active = 1 AND deleted_at IS NULL""",
            (password_hash, user_id, username, gen, DISABLED_PASSWORD_HASH),
        )
        return cursor.rowcount == 1
