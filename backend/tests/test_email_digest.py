"""Email digests: SMTP settings, the per-user preference, what a digest
contains, when it is sent, and one-click unsubscribe."""
import json
from datetime import datetime, timedelta, timezone
from email import message_from_bytes, policy

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.config import settings
from app.main import app
from app.services import email_digest, mailer
from app.services.email_digest import period_start, send_due_digests, unsubscribe_token


class FakeSMTP:
    """Stands in for smtplib.SMTP / SMTP_SSL: the SMTP server is the
    external boundary, so tests record what would have been sent."""

    sent: list = []
    fail_with: Exception | None = None
    instances: list = []

    def __init__(self, host, port, timeout=None, **kwargs):
        self.host, self.port = host, port
        self.started_tls = False
        self.login_args = None
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, **kwargs):
        self.started_tls = True

    def login(self, user, password):
        self.login_args = (user, password)

    def send_message(self, msg):
        if FakeSMTP.fail_with is not None:
            raise FakeSMTP.fail_with
        FakeSMTP.sent.append(message_from_bytes(msg.as_bytes(), policy=policy.default))


@pytest.fixture
def smtp(monkeypatch):
    FakeSMTP.sent = []
    FakeSMTP.instances = []
    FakeSMTP.fail_with = None
    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", FakeSMTP)
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USER", "wiki-bot")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", type(settings.SMTP_PASSWORD)("s3cret"))
    monkeypatch.setattr(settings, "SMTP_FROM", "wiki@example.test")
    monkeypatch.setattr(settings, "SMTP_TLS", "starttls")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.test")
    return FakeSMTP


@pytest.fixture(autouse=True)
async def _drop_digest_users(db):
    rows = await db.execute_fetchall("SELECT COALESCE(MAX(id), 0) AS m FROM users")
    before = rows[0]["m"]
    yield
    await db.execute("DELETE FROM users WHERE id > ? AND username LIKE 'dg-%'", (before,))
    await db.commit()


async def _make_user(db, username, email="", role="editor"):
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role, email) VALUES (?, ?, ?, ?)",
        (username, hash_password("pw"), role, email),
    )
    await db.commit()
    return cursor.lastrowid


def _client_for(user_id, username, role="editor"):
    token = create_token(user_id, username, role)
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )


async def _subscribe(db, username, frequency="daily", language="zh-TW"):
    uid = await _make_user(db, username, email=f"{username}@example.test")
    async with _client_for(uid, username) as c:
        res = await c.put(
            "/api/auth/profile",
            json={"digest_frequency": frequency, "digest_language": language},
        )
        assert res.status_code == 200, res.text
    return uid


async def _notify(db, user_id, event, page, actor_id=None):
    await db.execute(
        """INSERT INTO notifications (user_id, event, page_id, actor_id, metadata)
           VALUES (?, ?, ?, ?, ?)""",
        (user_id, event, page["id"], actor_id,
         json.dumps({"event": event, "title": page["title"], "slug": page["slug"]})),
    )
    await db.commit()


async def _page(admin_client, title):
    res = await admin_client.post("/api/pages", json={"title": title, "content_md": "body"})
    assert res.status_code == 201
    return res.json()


def _tomorrow():
    return datetime.now(timezone.utc) + timedelta(days=1, hours=1)


def _mails_to(smtp, address):
    return [m for m in smtp.sent if m["To"] == address]


def _text_of(msg):
    return msg.get_body(preferencelist=("plain",)).get_content()


def _html_of(msg):
    return msg.get_body(preferencelist=("html",)).get_content()


# ── Schedule ────────────────────────────────────────────────────────────


def test_daily_period_starts_at_todays_hour_once_it_has_passed():
    now = datetime(2026, 12, 2, 9, 30)  # Wednesday, local wall clock
    assert period_start(now, "daily", 8) == datetime(2026, 12, 2, 8, 0)


def test_daily_period_starts_yesterday_before_the_hour():
    now = datetime(2026, 12, 2, 7, 59)
    assert period_start(now, "daily", 8) == datetime(2026, 12, 1, 8, 0)


def test_weekly_period_starts_on_the_latest_monday_hour():
    assert period_start(datetime(2026, 12, 2, 9, 0), "weekly", 8) == datetime(2026, 11, 30, 8, 0)
    # Monday before the hour still belongs to the previous week.
    assert period_start(datetime(2026, 11, 30, 7, 0), "weekly", 8) == datetime(2026, 11, 23, 8, 0)


# ── Settings ────────────────────────────────────────────────────────────


async def test_settings_report_email_disabled_without_smtp_host(client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    body = (await client.get("/api/settings")).json()
    assert body["email_enabled"] is False
    assert body["digest_hour"] == 8


async def test_settings_report_email_enabled_with_smtp(client, smtp):
    assert (await client.get("/api/settings")).json()["email_enabled"] is True


async def test_admin_can_change_digest_hour(admin_client):
    res = await admin_client.put("/api/settings", json={"digest_hour": 18})
    assert res.status_code == 200
    assert res.json()["digest_hour"] == 18
    await admin_client.put("/api/settings", json={"digest_hour": 8})


async def test_digest_hour_rejects_out_of_range(admin_client):
    res = await admin_client.put("/api/settings", json={"digest_hour": 24})
    assert res.status_code == 422


async def test_test_email_goes_to_the_admins_own_address(admin_client, admin_user, db, smtp):
    await db.execute("UPDATE users SET email = 'boss@example.test' WHERE id = ?", (admin_user["user"]["id"],))
    await db.commit()
    try:
        res = await admin_client.post("/api/settings/test-email")
        assert res.status_code == 200, res.text
        assert res.json() == {"sent_to": "boss@example.test"}
        [msg] = smtp.sent
        assert msg["To"] == "boss@example.test"
        assert msg["From"] == "wiki@example.test"
        inst = smtp.instances[-1]
        assert inst.started_tls and inst.login_args == ("wiki-bot", "s3cret")
    finally:
        await db.execute("UPDATE users SET email = '' WHERE id = ?", (admin_user["user"]["id"],))
        await db.commit()


async def test_test_email_reports_the_smtp_error(admin_client, admin_user, db, smtp):
    await db.execute("UPDATE users SET email = 'boss@example.test' WHERE id = ?", (admin_user["user"]["id"],))
    await db.commit()
    smtp.fail_with = OSError("connection refused by relay")
    try:
        res = await admin_client.post("/api/settings/test-email")
        assert res.status_code == 502
        assert "connection refused by relay" in res.json()["detail"]
    finally:
        await db.execute("UPDATE users SET email = '' WHERE id = ?", (admin_user["user"]["id"],))
        await db.commit()


async def test_test_email_needs_the_admin_to_have_an_email(admin_client, smtp):
    res = await admin_client.post("/api/settings/test-email")
    assert res.status_code == 400


async def test_test_email_needs_smtp(admin_client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    res = await admin_client.post("/api/settings/test-email")
    assert res.status_code == 400


async def test_test_email_is_admin_only(auth_client, smtp):
    res = await auth_client.post("/api/settings/test-email")
    assert res.status_code == 403


# ── Profile preference ──────────────────────────────────────────────────


async def test_digest_is_off_by_default(db):
    uid = await _make_user(db, "dg-default", email="dg-default@example.test")
    async with _client_for(uid, "dg-default") as c:
        body = (await c.get("/api/auth/profile")).json()
    assert body["digest_frequency"] == "off"


async def test_user_can_choose_weekly_digest(db, smtp):
    uid = await _make_user(db, "dg-weekly", email="dg-weekly@example.test")
    async with _client_for(uid, "dg-weekly") as c:
        res = await c.put("/api/auth/profile", json={"digest_frequency": "weekly", "digest_language": "ja"})
        assert res.status_code == 200
        assert res.json()["digest_frequency"] == "weekly"
        assert (await c.get("/api/auth/profile")).json()["digest_frequency"] == "weekly"


async def test_digest_needs_an_email_address(db, smtp):
    uid = await _make_user(db, "dg-noemail")
    async with _client_for(uid, "dg-noemail") as c:
        res = await c.put("/api/auth/profile", json={"digest_frequency": "daily", "digest_language": "en"})
    assert res.status_code == 400
    assert "need an email address" in res.json()["detail"]


async def test_digest_needs_smtp(db, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    uid = await _make_user(db, "dg-nosmtp", email="dg-nosmtp@example.test")
    async with _client_for(uid, "dg-nosmtp") as c:
        res = await c.put("/api/auth/profile", json={"digest_frequency": "daily", "digest_language": "en"})
    assert res.status_code == 400
    assert "SMTP_HOST" in res.json()["detail"]


async def test_digest_error_names_the_missing_sender(db, smtp, monkeypatch):
    # SMTP_HOST is set but there is no sender address: the message must not
    # send the admin looking at SMTP_HOST alone.
    monkeypatch.setattr(settings, "SMTP_FROM", "")
    monkeypatch.setattr(settings, "SMTP_USER", "")
    uid = await _make_user(db, "dg-nosender", email="dg-nosender@example.test")
    async with _client_for(uid, "dg-nosender") as c:
        res = await c.put("/api/auth/profile", json={"digest_frequency": "daily"})
    assert res.status_code == 400
    assert "SMTP_FROM" in res.json()["detail"]


async def test_resending_only_the_current_frequency_is_idempotent(db, smtp):
    uid = await _subscribe(db, "dg-idem")
    async with _client_for(uid, "dg-idem") as c:
        current = (await c.get("/api/auth/profile")).json()["digest_frequency"]
        res = await c.put("/api/auth/profile", json={"digest_frequency": current})
    assert res.status_code == 200
    assert res.json()["digest_frequency"] == current


async def test_resent_digest_frequency_does_not_block_other_fields(db, smtp, monkeypatch):
    """A client re-sending the whole profile keeps working after SMTP goes away."""
    uid = await _subscribe(db, "dg-resend")
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    async with _client_for(uid, "dg-resend") as c:
        current = (await c.get("/api/auth/profile")).json()["digest_frequency"]
        assert current != "off"
        res = await c.put(
            "/api/auth/profile",
            json={"display_name": "Renamed", "bio": "hi", "digest_frequency": current, "digest_language": "en"},
        )
    assert res.status_code == 200
    assert res.json()["display_name"] == "Renamed"
    assert res.json()["digest_frequency"] == current


async def test_off_and_unchanged_frequency_pass_without_email_or_smtp(db, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    uid = await _make_user(db, "dg-offonly")
    async with _client_for(uid, "dg-offonly") as c:
        res = await c.put("/api/auth/profile", json={"display_name": "Off", "digest_frequency": "off"})
    assert res.status_code == 200
    assert res.json()["display_name"] == "Off"


async def test_clearing_the_email_turns_the_digest_off(db, smtp):
    uid = await _subscribe(db, "dg-clear")
    async with _client_for(uid, "dg-clear") as c:
        res = await c.put("/api/auth/profile", json={"email": ""})
    assert res.json()["digest_frequency"] == "off"


async def test_unknown_digest_language_is_rejected(db, smtp):
    uid = await _make_user(db, "dg-lang", email="dg-lang@example.test")
    async with _client_for(uid, "dg-lang") as c:
        res = await c.put("/api/auth/profile", json={"digest_frequency": "daily", "digest_language": "fr"})
    assert res.status_code == 422


# ── Sending ─────────────────────────────────────────────────────────────


async def test_digest_lists_unread_notifications_grouped_by_page(admin_client, admin_user, db, smtp):
    uid = await _subscribe(db, "dg-reader")
    actor = admin_user["user"]["id"]
    alpha = await _page(admin_client, "dg Alpha 頁")
    beta = await _page(admin_client, "dg Beta 頁")
    await _notify(db, uid, "page.updated", alpha, actor)
    await _notify(db, uid, "page.updated", alpha, actor)
    await _notify(db, uid, "page.review_due", beta)

    await send_due_digests(db, now=_tomorrow())

    [msg] = _mails_to(smtp, "dg-reader@example.test")
    assert "2" in msg["Subject"]
    text = _text_of(msg)
    assert text.count("dg Alpha 頁") == 1
    assert "（2 次）" in text
    assert f"https://wiki.example.test/page/{alpha['slug']}" in text
    assert "dg Beta 頁" in text and "該複查了" in text
    assert f"https://wiki.example.test/page/{beta['slug']}" in _html_of(msg)


async def test_digest_is_written_in_the_chosen_language(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-english", language="en")
    page = await _page(admin_client, "dg english page")
    await _notify(db, uid, "page.review_due", page)

    await send_due_digests(db, now=_tomorrow())

    [msg] = _mails_to(smtp, "dg-english@example.test")
    assert "Time to review" in _text_of(msg)


async def test_read_notifications_are_left_out(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-read")
    page = await _page(admin_client, "dg already read")
    await _notify(db, uid, "page.review_due", page)
    await db.execute("UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ?", (uid,))
    await db.commit()

    await send_due_digests(db, now=_tomorrow())

    assert _mails_to(smtp, "dg-read@example.test") == []


async def test_notifications_from_before_subscribing_are_left_out(admin_client, db, smtp):
    uid = await _make_user(db, "dg-late", email="dg-late@example.test")
    page = await _page(admin_client, "dg old news")
    await _notify(db, uid, "page.review_due", page)
    async with _client_for(uid, "dg-late") as c:
        await c.put("/api/auth/profile", json={"digest_frequency": "daily", "digest_language": "en"})

    await send_due_digests(db, now=_tomorrow())

    assert _mails_to(smtp, "dg-late@example.test") == []


async def test_nothing_is_sent_before_the_next_period(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-early")
    page = await _page(admin_client, "dg too early")
    await _notify(db, uid, "page.review_due", page)

    await send_due_digests(db, now=datetime.now(timezone.utc))

    assert _mails_to(smtp, "dg-early@example.test") == []


async def test_each_period_sends_at_most_one_digest(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-once")
    page = await _page(admin_client, "dg once")
    await _notify(db, uid, "page.review_due", page)

    await send_due_digests(db, now=_tomorrow())
    await _notify(db, uid, "page.review_due", page)
    await send_due_digests(db, now=_tomorrow() + timedelta(minutes=10))

    assert len(_mails_to(smtp, "dg-once@example.test")) == 1


async def test_next_digest_only_has_what_arrived_since_the_last(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-next")
    first = await _page(admin_client, "dg first round")
    second = await _page(admin_client, "dg second round")
    await _notify(db, uid, "page.review_due", first)
    await send_due_digests(db, now=_tomorrow())
    await _notify(db, uid, "page.review_due", second)

    await send_due_digests(db, now=_tomorrow() + timedelta(days=1))

    later = _mails_to(smtp, "dg-next@example.test")[1]
    assert "dg second round" in _text_of(later)
    assert "dg first round" not in _text_of(later)


async def test_empty_digest_is_not_sent(db, smtp):
    await _subscribe(db, "dg-empty")
    await send_due_digests(db, now=_tomorrow())
    assert _mails_to(smtp, "dg-empty@example.test") == []


async def test_pages_the_user_can_no_longer_read_are_left_out(admin_client, admin_user, db, smtp):
    uid = await _subscribe(db, "dg-locked")
    secret = await _page(admin_client, "dg secret plans")
    await _notify(db, uid, "page.review_due", secret)
    res = await admin_client.put(
        f"/api/pages/{secret['slug']}/acl",
        json={"rows": [{"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"}]},
    )
    assert res.status_code == 200, res.text

    await send_due_digests(db, now=_tomorrow())

    assert _mails_to(smtp, "dg-locked@example.test") == []


async def test_deleted_pages_are_listed_without_a_link(admin_client, admin_user, db, smtp):
    uid = await _subscribe(db, "dg-trash")
    page = await _page(admin_client, "dg gone page")
    assert (await admin_client.delete(f"/api/pages/{page['slug']}")).status_code in (200, 204)
    await _notify(db, uid, "page.deleted", page, admin_user["user"]["id"])

    await send_due_digests(db, now=_tomorrow())

    [msg] = _mails_to(smtp, "dg-trash@example.test")
    assert "dg gone page" in _text_of(msg)
    assert f"/page/{page['slug']}" not in _text_of(msg)


async def test_inactive_users_get_no_digest(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-inactive")
    page = await _page(admin_client, "dg inactive")
    await _notify(db, uid, "page.review_due", page)
    await db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (uid,))
    await db.commit()

    await send_due_digests(db, now=_tomorrow())

    assert _mails_to(smtp, "dg-inactive@example.test") == []


async def test_failed_send_is_retried_on_the_next_check(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-retry")
    page = await _page(admin_client, "dg retry")
    await _notify(db, uid, "page.review_due", page)

    smtp.fail_with = OSError("relay down")
    await send_due_digests(db, now=_tomorrow())
    smtp.fail_with = None
    await send_due_digests(db, now=_tomorrow() + timedelta(minutes=10))

    assert len(_mails_to(smtp, "dg-retry@example.test")) == 1


async def test_digest_carries_one_click_unsubscribe_headers(admin_client, db, smtp):
    uid = await _subscribe(db, "dg-headers")
    page = await _page(admin_client, "dg headers")
    await _notify(db, uid, "page.review_due", page)

    await send_due_digests(db, now=_tomorrow())

    [msg] = _mails_to(smtp, "dg-headers@example.test")
    token = unsubscribe_token(uid)
    assert msg["List-Unsubscribe"] == f"<https://wiki.example.test/api/digest/unsubscribe?token={token}>"
    assert msg["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    assert f"https://wiki.example.test/unsubscribe?token={token}" in _text_of(msg)


async def test_digest_loop_survives_a_check_that_raises(monkeypatch):
    calls = []

    async def boom(db, now=None):
        calls.append(1)
        raise RuntimeError("db hiccup")

    async def stop_after_second_sleep(seconds):
        if len(calls) >= 2:
            raise KeyboardInterrupt

    monkeypatch.setattr(email_digest, "send_due_digests", boom)
    monkeypatch.setattr(email_digest.asyncio, "sleep", stop_after_second_sleep)
    with pytest.raises(KeyboardInterrupt):
        await email_digest.digest_loop()
    assert len(calls) == 2


# ── Unsubscribe ─────────────────────────────────────────────────────────


async def test_unsubscribe_link_turns_the_digest_off_without_login(client, db, smtp):
    uid = await _subscribe(db, "dg-bye")
    res = await client.post("/api/digest/unsubscribe", params={"token": unsubscribe_token(uid)})
    assert res.status_code == 200
    rows = await db.execute_fetchall("SELECT digest_frequency FROM users WHERE id = ?", (uid,))
    assert rows[0]["digest_frequency"] == "off"


async def test_one_click_unsubscribe_accepts_the_mail_client_form_post(client, db, smtp):
    uid = await _subscribe(db, "dg-oneclick")
    res = await client.post(
        "/api/digest/unsubscribe",
        params={"token": unsubscribe_token(uid)},
        content="List-Unsubscribe=One-Click",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert res.status_code == 200
    rows = await db.execute_fetchall("SELECT digest_frequency FROM users WHERE id = ?", (uid,))
    assert rows[0]["digest_frequency"] == "off"


async def test_unsubscribe_rejects_a_forged_token(client):
    res = await client.post("/api/digest/unsubscribe", params={"token": "not-a-token"})
    assert res.status_code == 400


# ── Addresses that can't be a single mailbox ───────────────────────────────


async def test_profile_rejects_an_email_with_a_line_break(db):
    uid = await _make_user(db, "dg-crlf")
    async with _client_for(uid, "dg-crlf") as c:
        res = await c.put("/api/auth/profile", json={"email": "dg@example.test\r\nBcc: x@example.test"})
    assert res.status_code in (400, 422)


async def test_admin_cannot_set_an_email_with_a_line_break(db, admin_client):
    uid = await _make_user(db, "dg-crlf-admin")
    res = await admin_client.put(f"/api/users/{uid}", json={"email": "a@example.test\nb@example.test"})
    assert res.status_code in (400, 422)


async def test_one_unusable_stored_address_does_not_stop_other_digests(admin_client, db, smtp):
    bad = await _subscribe(db, "dg-bad")
    # 舊資料或直接改資料庫留下的無效地址，不能卡住其他人的摘要
    await db.execute("UPDATE users SET email = ? WHERE id = ?", ("dg-bad@example.test\r\nBcc: x@example.test", bad))
    await db.commit()
    good = await _subscribe(db, "dg-good")
    page = await _page(admin_client, "dg shared page")
    await _notify(db, bad, "page.review_due", page)
    await _notify(db, good, "page.review_due", page)

    await send_due_digests(db, now=_tomorrow())

    assert len(_mails_to(smtp, "dg-good@example.test")) == 1
