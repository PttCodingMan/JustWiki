"""Site-wide branding, homepage, session and upload settings.

GET is anonymous on purpose: the Login page renders before any user is
authenticated, and it needs to know the configured title/subtitle.
PUT is admin-only.

Storage and defaults live in services/site_settings.py; missing keys fall
through to the defaults so the API always returns the full set and the
frontend can index by key without null-checks.
"""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from app.auth import require_admin
from app.config import settings as app_settings
from app.database import get_db, write_transaction
from app.services import mailer
from app.services.site_settings import (
    BOOL_SETTINGS,
    CHOICE_SETTINGS,
    INT_SETTINGS,
    read_all,
)
from app.welcome import read_welcome_slugs

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _int_field(key: str):
    _, lo, hi = INT_SETTINGS[key]
    return Field(default=None, ge=lo, le=hi)


class SettingsResponse(BaseModel):
    site_name: str
    login_title: str
    login_subtitle: str
    home_page_slug: str
    footer_text: str
    session_days: int
    session_auto_renew: bool
    max_upload_mb: int
    password_min_length: int
    digest_hour: int
    mfa_enforcement: str
    ask_allow_guests: bool
    default_language: str
    # Server-side toggle, surfaced read-only so the frontend can decide
    # whether an unauthenticated visitor should be rendered as a guest
    # (Layout + read-only UI) or bounced to /login. Driven by the
    # ANONYMOUS_READ env var, not stored in site_settings.
    anonymous_read: bool
    # {UI language: slug} of the welcome letters still in the wiki.
    # With no home_page_slug, `/` opens the letter in the visitor's language.
    # Written by first-launch seeding, not editable through PUT.
    welcome_page_slugs: dict[str, str]
    # SMTP is configured, so the profile can offer email digests.
    email_enabled: bool


class SettingsUpdate(BaseModel):
    site_name: Optional[str] = Field(default=None, max_length=80)
    login_title: Optional[str] = Field(default=None, max_length=80)
    login_subtitle: Optional[str] = Field(default=None, max_length=200)
    home_page_slug: Optional[str] = Field(default=None, max_length=200)
    footer_text: Optional[str] = Field(default=None, max_length=200)
    session_days: Optional[int] = _int_field("session_days")
    session_auto_renew: Optional[bool] = None
    max_upload_mb: Optional[int] = _int_field("max_upload_mb")
    password_min_length: Optional[int] = _int_field("password_min_length")
    digest_hour: Optional[int] = _int_field("digest_hour")
    mfa_enforcement: Optional[Literal["off", "admins", "all"]] = None
    ask_allow_guests: Optional[bool] = None
    default_language: Optional[str] = None

    @field_validator("default_language")
    @classmethod
    def _shipped_language(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value not in CHOICE_SETTINGS["default_language"][1]:
            raise ValueError("not a language the interface ships")
        return value


async def _response() -> dict:
    return {
        **(await read_all()),
        "anonymous_read": app_settings.ANONYMOUS_READ,
        "welcome_page_slugs": await read_welcome_slugs(await get_db()),
        "email_enabled": mailer.email_enabled(),
    }


async def _check_home_page(db, raw: str | None) -> None:
    """422 unless the new home page slug names a live page.

    Empty clears the setting, and the stored value is let through unchanged:
    the admin form sends every field on each save, and a home page deleted
    since then must not block saving the others.
    """
    slug = (raw or "").strip()
    if not slug or slug == (await read_all())["home_page_slug"]:
        return
    rows = await db.execute_fetchall(
        "SELECT 1 FROM pages WHERE slug = ? AND deleted_at IS NULL", (slug,)
    )
    if not rows:
        raise HTTPException(status_code=422, detail="home_page_slug: no page has this slug")


@router.get("", response_model=SettingsResponse)
async def get_settings():
    return await _response()


@router.put("", response_model=SettingsResponse)
async def update_settings(body: SettingsUpdate, _=Depends(require_admin)):
    db = await get_db()
    payload = body.model_dump(exclude_none=True)
    await _check_home_page(db, payload.get("home_page_slug"))
    async with write_transaction(db):
        for key, raw in payload.items():
            if key in BOOL_SETTINGS:
                value = "1" if raw else "0"
            else:
                value = str(raw).strip()
            # Empty string clears the override so the next read returns the
            # built-in default. Without this, an admin couldn't blank the
            # branding fields back to "JustWiki" without redeploying.
            if value == "":
                await db.execute("DELETE FROM site_settings WHERE key = ?", (key,))
                continue
            await db.execute(
                """INSERT INTO site_settings (key, value, updated_at)
                   VALUES (?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(key) DO UPDATE SET
                       value = excluded.value,
                       updated_at = CURRENT_TIMESTAMP""",
                (key, value),
            )
    return await _response()


@router.post("/test-email")
async def send_test_email(user=Depends(require_admin)):
    """Send a test message to the calling admin's own address."""
    if not mailer.email_enabled():
        raise HTTPException(status_code=400, detail="SMTP is not configured")
    db = await get_db()
    rows = await db.execute_fetchall("SELECT email FROM users WHERE id = ?", (user["id"],))
    to = (rows[0]["email"] or "").strip() if rows else ""
    if not to:
        raise HTTPException(status_code=400, detail="Add an email address to your profile first")
    site = (await read_all())["site_name"]
    msg = mailer.build_message(
        to,
        f"{site}: test email",
        f"This test message from {site} shows that outgoing email works.",
    )
    try:
        await mailer.send_message(msg)
    except Exception as exc:
        # Admin-only, and the relay's own words are what they need to fix it.
        raise HTTPException(status_code=502, detail=f"Sending failed: {exc}") from exc
    return {"sent_to": to}
