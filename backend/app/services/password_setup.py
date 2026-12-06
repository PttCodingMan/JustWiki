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
  Issuing a link bumps the generation, so only the newest link works. An
  admin reset, deactivation or deletion bumps it too (or hides the row).
* Links are only for accounts nobody has claimed: no password yet and no
  SSO/LDAP identity linked. Such an account has never been signed in to, so
  bumping its generation ends no session. Once the invitee claims it
  through SSO, every outstanding link stops working.
* It is single-use because it only works while the account is unclaimed:
  `consume` sets the password with a guarded UPDATE, so the first use wins
  and every later use finds no row to update.
* It expires after `SETUP_LINK_HOURS`.
* No links while LDAP is enabled: a local password would make the account
  look local to `provision_ldap_user`, which then refuses the person's LDAP
  login.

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


# An account a link may be issued for or used on: live, active, no password
# and no SSO/LDAP identity linked.
_UNCLAIMED = """password_hash = ? AND is_active = 1 AND deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id = users.id)"""


def enabled() -> bool:
    return not settings.LDAP_ENABLED


async def issue(db, user_id: int) -> dict | None:
    """Return ``{setup_path, setup_expires_at}`` for an unclaimed account, or
    None when the account doesn't qualify or links are disabled. Revokes
    every earlier link for the account."""
    if not enabled():
        return None
    async with write_transaction(db):
        cursor = await db.execute(
            f"UPDATE users SET session_gen = session_gen + 1 WHERE id = ? AND {_UNCLAIMED}",
            (user_id, DISABLED_PASSWORD_HASH),
        )
        if cursor.rowcount != 1:
            return None
        rows = await db.execute_fetchall(
            "SELECT username, session_gen FROM users WHERE id = ?", (user_id,)
        )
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
    if not enabled():
        return None
    rows = await db.execute_fetchall(
        f"SELECT 1 FROM users WHERE id = ? AND username = ? AND session_gen = ? AND {_UNCLAIMED}",
        (user_id, username, gen, DISABLED_PASSWORD_HASH),
    )
    return claims if rows else None


async def consume(db, claims: tuple[int, str, int], password_hash: str) -> bool:
    """Set the password for ``claims`` (from `check`). False when the link
    was used, or the account changed, since it was checked."""
    user_id, username, gen = claims
    async with write_transaction(db):
        cursor = await db.execute(
            f"""UPDATE users SET password_hash = ?
                WHERE id = ? AND username = ? AND session_gen = ? AND {_UNCLAIMED}""",
            (password_hash, user_id, username, gen, DISABLED_PASSWORD_HASH),
        )
        return cursor.rowcount == 1
