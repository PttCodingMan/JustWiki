"""page_review: timestamp parsing, recipient fallbacks, the claim race and
the background reminder loop."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.auth import hash_password
from app.services import page_review
from app.services.page_review import _parse_ts, review_status, send_due_reminders


@pytest.fixture(autouse=True)
async def _drop_cov_users(db):
    """Hard-delete the cov-* users each test creates so the shared test DB's
    user count stays flat (tests elsewhere page through /api/users)."""
    rows = await db.execute_fetchall("SELECT COALESCE(MAX(id), 0) AS m FROM users")
    before = rows[0]["m"]
    yield
    await db.execute(
        "DELETE FROM users WHERE id > ? AND username LIKE 'cov-%'", (before,)
    )
    await db.commit()


def test_parse_ts_accepts_datetimes_and_strings():
    naive = datetime(2026, 1, 2, 3, 4, 5)
    assert _parse_ts(naive) == naive.replace(tzinfo=timezone.utc)
    aware = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone(timedelta(hours=8)))
    assert _parse_ts(aware) is aware
    # Fractional seconds / suffixes beyond the SQLite format are ignored.
    assert _parse_ts("2026-01-02 03:04:05.123456") == datetime(
        2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc
    )


def test_review_status_accepts_datetime_input():
    now = datetime(2026, 5, 1, tzinfo=timezone.utc)
    st = review_status(now - timedelta(days=2), 30, now=now)
    assert st == {"due_at": "2026-05-29 00:00:00", "days_left": 28, "status": "ok"}


async def _make_user(db, username, role="editor"):
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, ?)",
        (username, hash_password("pw"), role),
    )
    await db.commit()
    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,))
    return rows[0]["id"]


async def _due_review(admin_client, db, title, owner_id):
    res = await admin_client.post("/api/pages", json={"title": title, "content_md": "b"})
    assert res.status_code == 201
    page = res.json()
    r = await admin_client.put(
        f"/api/pages/{page['slug']}/review", json={"owner_id": owner_id, "interval_days": 5}
    )
    assert r.status_code == 200, r.text
    await db.execute(
        "UPDATE page_reviews SET reviewed_at = datetime('now', '-6 days') WHERE page_id = ?",
        (page["id"],),
    )
    await db.commit()
    return page


async def _due_notes(db, page_id):
    rows = await db.execute_fetchall(
        "SELECT user_id FROM notifications WHERE page_id = ? AND event = 'page.review_due'",
        (page_id,),
    )
    return [r["user_id"] for r in rows]


@pytest.mark.asyncio
async def test_deactivated_owner_falls_back_to_creator(admin_client, admin_user, db):
    owner = await _make_user(db, "cov-review-inactive")
    page = await _due_review(admin_client, db, "cov-review-inactive-owner", owner)
    await db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (owner,))
    await db.commit()

    assert await send_due_reminders(db) >= 1
    assert await _due_notes(db, page["id"]) == [admin_user["user"]["id"]]


@pytest.mark.asyncio
async def test_owner_who_lost_read_access_falls_back_to_creator(admin_client, admin_user, db):
    owner = await _make_user(db, "cov-review-locked-out")
    page = await _due_review(admin_client, db, "cov-review-acl-owner", owner)
    # Restrict the page to the admin only: the owner can no longer read it.
    acl = await admin_client.put(
        f"/api/pages/{page['slug']}/acl",
        json={"rows": [{"principal_type": "user", "principal_id": admin_user["user"]["id"],
                        "permission": "manage"}]},
    )
    assert acl.status_code == 200, acl.text

    await send_due_reminders(db)
    assert await _due_notes(db, page["id"]) == [admin_user["user"]["id"]]


@pytest.mark.asyncio
async def test_no_usable_recipient_still_claims_cycle(admin_client, db):
    owner = await _make_user(db, "cov-review-gone")
    page = await _due_review(admin_client, db, "cov-review-nobody", owner)
    await db.execute("UPDATE users SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", (owner,))
    await db.execute("UPDATE pages SET created_by = NULL WHERE id = ?", (page["id"],))
    await db.commit()

    assert await send_due_reminders(db) >= 1
    assert await _due_notes(db, page["id"]) == []
    rows = await db.execute_fetchall(
        "SELECT notified_at FROM page_reviews WHERE page_id = ?", (page["id"],)
    )
    assert rows[0]["notified_at"] is not None


class _StaleSelectDb:
    """Delegates to the real connection but makes the initial due-scan
    return a row that is no longer due by the time the claim runs — the
    state a concurrent verify (or a second process) leaves behind."""

    def __init__(self, real, fake_rows):
        self._real = real
        self._fake_rows = fake_rows
        self._first = True

    async def execute_fetchall(self, sql, params=()):
        if self._first:
            self._first = False
            return self._fake_rows
        return await self._real.execute_fetchall(sql, params)

    def __getattr__(self, name):
        return getattr(self._real, name)


@pytest.mark.asyncio
async def test_claim_lost_to_concurrent_verify_sends_nothing(admin_client, auth_user, db):
    page = await _due_review(admin_client, db, "cov-review-race", auth_user["user"]["id"])
    # A verify lands after the SELECT: review is no longer due.
    await db.execute(
        "UPDATE page_reviews SET reviewed_at = CURRENT_TIMESTAMP WHERE page_id = ?",
        (page["id"],),
    )
    await db.commit()
    stale_row = {
        "page_id": page["id"], "owner_id": auth_user["user"]["id"], "interval_days": 5,
        "reviewed_at": "2000-01-01 00:00:00", "slug": page["slug"], "title": page["title"],
        "version": 1, "updated_at": None, "created_by": None,
    }
    sent = await send_due_reminders(_StaleSelectDb(db, [stale_row]))
    assert sent == 0
    assert await _due_notes(db, page["id"]) == []
    rows = await db.execute_fetchall(
        "SELECT notified_at FROM page_reviews WHERE page_id = ?", (page["id"],)
    )
    assert rows[0]["notified_at"] is None


@pytest.mark.asyncio
async def test_reminder_loop_logs_counts_survives_errors_and_cancels(monkeypatch, caplog):
    sleeps = []

    async def fake_sleep(seconds):
        sleeps.append(seconds)

    outcomes = iter([2, RuntimeError("db hiccup"), 0, asyncio.CancelledError()])

    async def fake_send(db):
        result = next(outcomes)
        if isinstance(result, BaseException):
            raise result
        return result

    monkeypatch.setattr(
        page_review,
        "asyncio",
        SimpleNamespace(sleep=fake_sleep, CancelledError=asyncio.CancelledError),
    )
    monkeypatch.setattr(page_review, "send_due_reminders", fake_send)

    caplog.set_level("INFO", logger="justwiki.review")
    with pytest.raises(asyncio.CancelledError):
        await page_review.review_reminder_loop()

    assert sleeps == [
        page_review.INITIAL_DELAY_SECONDS,
        page_review.CHECK_INTERVAL_SECONDS,
        page_review.CHECK_INTERVAL_SECONDS,
        page_review.CHECK_INTERVAL_SECONDS,
    ]
    messages = [r.getMessage() for r in caplog.records]
    assert "Sent review reminders for 2 page(s)" in messages
    assert "Review reminder check failed" in messages
    # A zero-count pass logs nothing.
    assert sum("Sent review reminders" in m for m in messages) == 1
