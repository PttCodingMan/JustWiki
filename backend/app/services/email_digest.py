"""Daily / weekly email digests of each subscriber's unread notifications.

A user opts in from their profile. Every check, users whose current period
(daily or weekly, starting at the `digest_hour` site setting in the server's
local time zone) has not been handled yet get one email listing the unread
notifications that arrived after `digest_after_id`, grouped by page. Pages
the user can no longer read are left out. A failed send leaves the markers
alone, so the next check retries it.
"""
import asyncio
import html
import logging
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from itsdangerous import BadSignature, URLSafeSerializer

from app.config import settings
from app.database import get_db, request_db_context, write_transaction
from app.services import mailer
from app.services.acl import resolve_page_permission
from app.services.site_settings import get_int, read_all

logger = logging.getLogger("justwiki.digest")

FREQUENCIES = ("off", "daily", "weekly")
LANGUAGES = ("en", "zh-TW", "ja", "ko")

CHECK_INTERVAL_SECONDS = 300
# Grace period after startup so the first check doesn't compete with boot work.
INITIAL_DELAY_SECONDS = 60

_SQL_TS = "%Y-%m-%d %H:%M:%S"
_UNSUBSCRIBE_SALT = "email-digest-unsubscribe"

# `{actor}` is the person behind the event; `{count}` how many times it happened.
_STRINGS = {
    "en": {
        "subject": {"daily": "{site} daily digest: {n} page(s) with news",
                    "weekly": "{site} weekly digest: {n} page(s) with news"},
        "intro": "Here is what you haven't read on {site} yet.",
        "page.updated": "{actor} updated it",
        "page.created": "{actor} created it",
        "page.deleted": "{actor} deleted it",
        "mention": "{actor} mentioned you",
        "page.review_due": "Time to review it",
        "page.thanked": "{actor} thanked you for it",
        "other": "{event}",
        "times": " ({count} times)",
        "someone": "Someone",
        "open": "Open page",
        "deleted": "(moved to trash)",
        "footer": {"daily": "You get this because you turned on the daily digest in your {site} profile.",
                   "weekly": "You get this because you turned on the weekly digest in your {site} profile."},
        "unsubscribe": "Unsubscribe",
    },
    "zh-TW": {
        "subject": {"daily": "{site} 每日摘要：{n} 個頁面有新動態",
                    "weekly": "{site} 每週摘要：{n} 個頁面有新動態"},
        "intro": "以下是你在 {site} 還沒讀的通知。",
        "page.updated": "{actor} 更新了這頁",
        "page.created": "{actor} 建立了這頁",
        "page.deleted": "{actor} 刪除了這頁",
        "mention": "{actor} 提到了你",
        "page.review_due": "這頁該複查了",
        "page.thanked": "{actor} 謝謝你寫了這頁",
        "other": "{event}",
        "times": "（{count} 次）",
        "someone": "有人",
        "open": "開啟頁面",
        "deleted": "（已移到回收桶）",
        "footer": {"daily": "你收到這封信，是因為在 {site} 的個人設定開啟了每日摘要。",
                   "weekly": "你收到這封信，是因為在 {site} 的個人設定開啟了每週摘要。"},
        "unsubscribe": "取消訂閱",
    },
    "ja": {
        "subject": {"daily": "{site} デイリーダイジェスト：{n} ページに新しい動き",
                    "weekly": "{site} ウィークリーダイジェスト：{n} ページに新しい動き"},
        "intro": "{site} でまだ読んでいない通知です。",
        "page.updated": "{actor} が更新しました",
        "page.created": "{actor} が作成しました",
        "page.deleted": "{actor} が削除しました",
        "mention": "{actor} があなたをメンションしました",
        "page.review_due": "レビュー期限です",
        "page.thanked": "{actor} さんがお礼しました",
        "other": "{event}",
        "times": "（{count} 回）",
        "someone": "誰か",
        "open": "ページを開く",
        "deleted": "（ゴミ箱に移動済み）",
        "footer": {"daily": "{site} のプロフィールでデイリーダイジェストをオンにしているため、このメールが届いています。",
                   "weekly": "{site} のプロフィールでウィークリーダイジェストをオンにしているため、このメールが届いています。"},
        "unsubscribe": "配信停止",
    },
    "ko": {
        "subject": {"daily": "{site} 일일 요약: {n}개 페이지에 새 소식",
                    "weekly": "{site} 주간 요약: {n}개 페이지에 새 소식"},
        "intro": "{site}에서 아직 읽지 않은 알림입니다.",
        "page.updated": "{actor}님이 업데이트했습니다",
        "page.created": "{actor}님이 만들었습니다",
        "page.deleted": "{actor}님이 삭제했습니다",
        "mention": "{actor}님이 회원님을 언급했습니다",
        "page.review_due": "검토 기한입니다",
        "page.thanked": "{actor}님이 감사를 전했습니다",
        "other": "{event}",
        "times": " ({count}회)",
        "someone": "누군가",
        "open": "페이지 열기",
        "deleted": "(휴지통으로 이동됨)",
        "footer": {"daily": "{site} 프로필에서 일일 요약을 켜 두셨기 때문에 이 메일을 받으셨습니다.",
                   "weekly": "{site} 프로필에서 주간 요약을 켜 두셨기 때문에 이 메일을 받으셨습니다."},
        "unsubscribe": "구독 취소",
    },
}


def period_start(now_local: datetime, frequency: str, hour: int) -> datetime:
    """Start of the digest period `now_local` falls in (naive local time)."""
    start = now_local.replace(hour=hour, minute=0, second=0, microsecond=0)
    if frequency == "weekly":
        start -= timedelta(days=start.weekday())
        if start > now_local:
            start -= timedelta(days=7)
    elif start > now_local:
        start -= timedelta(days=1)
    return start


def _serializer() -> URLSafeSerializer:
    return URLSafeSerializer(settings.SECRET_KEY.get_secret_value(), salt=_UNSUBSCRIBE_SALT)


def unsubscribe_token(user_id: int) -> str:
    return _serializer().dumps({"u": user_id})


def read_unsubscribe_token(token: str) -> int | None:
    try:
        data = _serializer().loads(token)
    except BadSignature:
        return None
    user_id = data.get("u") if isinstance(data, dict) else None
    return user_id if isinstance(user_id, int) else None


def _base_url() -> str:
    return settings.PUBLIC_BASE_URL.rstrip("/")


@dataclass
class PageDigest:
    title: str
    slug: str
    deleted: bool
    # (event, actor name or None) → how many times, in first-seen order.
    events: Counter = field(default_factory=Counter)


async def newest_notification_id(db, user_id: int) -> int:
    rows = await db.execute_fetchall(
        "SELECT COALESCE(MAX(id), 0) AS m FROM notifications WHERE user_id = ?", (user_id,)
    )
    return rows[0]["m"]


async def _collect(db, user: dict) -> list[PageDigest]:
    rows = await db.execute_fetchall(
        """SELECT n.event, n.page_id, p.title, p.slug, p.deleted_at,
                  COALESCE(NULLIF(a.display_name, ''), a.username) AS actor_name
           FROM notifications n
           JOIN pages p ON p.id = n.page_id
           LEFT JOIN users a ON a.id = n.actor_id
           WHERE n.user_id = ? AND n.id > ? AND n.read_at IS NULL
           ORDER BY n.id DESC""",
        (user["id"], user["digest_after_id"]),
    )
    pages: dict[int, PageDigest] = {}
    readable: dict[int, bool] = {}
    for row in rows:
        page_id = row["page_id"]
        if page_id not in readable:
            perm = await resolve_page_permission(db, user, page_id)
            readable[page_id] = perm != "none"
        if not readable[page_id]:
            continue
        digest = pages.setdefault(
            page_id, PageDigest(row["title"], row["slug"], row["deleted_at"] is not None)
        )
        digest.events[(row["event"], row["actor_name"])] += 1
    return list(pages.values())


def _event_line(strings: dict, event: str, actor: str | None, count: int) -> str:
    template = strings.get(event, strings["other"])
    line = template.format(actor=actor or strings["someone"], event=event)
    if count > 1:
        line += strings["times"].format(count=count)
    return line


def render_digest(
    pages: list[PageDigest], frequency: str, language: str, site: str, user_id: int
) -> tuple[str, str, str, dict[str, str]]:
    """Return (subject, plain text, html, extra headers)."""
    s = _STRINGS.get(language, _STRINGS["en"])
    base = _base_url()
    token = unsubscribe_token(user_id)
    unsubscribe_page = f"{base}/unsubscribe?token={token}"
    one_click = f"{base}/api/digest/unsubscribe?token={token}"

    subject = s["subject"][frequency].format(site=site, n=len(pages))
    intro = s["intro"].format(site=site)
    footer = s["footer"][frequency].format(site=site)

    text_parts = [intro, ""]
    html_items = []
    for page in pages:
        lines = [_event_line(s, ev, actor, n) for (ev, actor), n in page.events.items()]
        link = None if page.deleted else f"{base}/page/{page.slug}"
        heading = page.title + (f" {s['deleted']}" if page.deleted else "")
        text_parts.append(f"■ {heading}")
        text_parts.extend(f"  {line}" for line in lines)
        if link:
            text_parts.append(f"  {link}")
        text_parts.append("")

        title_html = html.escape(page.title)
        if link:
            title_html = (
                f'<a href="{html.escape(link)}" style="color:#111;text-decoration:none">'
                f"{title_html}</a>"
            )
        else:
            title_html += f' <span style="color:#777">{html.escape(s["deleted"])}</span>'
        lines_html = "".join(
            f'<li style="margin:2px 0;color:#444">{html.escape(line)}</li>' for line in lines
        )
        html_items.append(
            '<tr><td style="padding:14px 0;border-top:1px solid #e5e5e5">'
            f'<div style="font-size:16px;font-weight:600">{title_html}</div>'
            f'<ul style="margin:6px 0 0;padding-left:18px;font-size:14px">{lines_html}</ul>'
            "</td></tr>"
        )

    text_parts += ["—", footer, s["unsubscribe"], unsubscribe_page]
    text = "\n".join(text_parts)
    html_body = (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#fff;'
        'font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111">'
        '<table role="presentation" style="max-width:560px;width:100%;border-collapse:collapse">'
        f'<tr><td style="padding-bottom:8px;font-size:20px;font-weight:700">{html.escape(site)}</td></tr>'
        f'<tr><td style="padding-bottom:12px;font-size:14px;color:#444">{html.escape(intro)}</td></tr>'
        + "".join(html_items)
        + '<tr><td style="padding-top:20px;border-top:1px solid #e5e5e5;font-size:12px;color:#777">'
        f"{html.escape(footer)} "
        f'<a href="{html.escape(unsubscribe_page)}" style="color:#777">{html.escape(s["unsubscribe"])}</a>'
        "</td></tr></table></body></html>"
    )
    headers = {
        "List-Unsubscribe": f"<{one_click}>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    }
    return subject, text, html_body, headers


def _sql_ts(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime(_SQL_TS)


async def send_due_digests(db, now: datetime | None = None) -> int:
    """Send every digest whose period has started. Returns how many were sent."""
    if not mailer.email_enabled():
        return 0
    now = now or datetime.now(timezone.utc)
    now_local = now.astimezone().replace(tzinfo=None)
    hour = await get_int("digest_hour")
    site = (await read_all())["site_name"]

    users = await db.execute_fetchall(
        """SELECT id, role, email, digest_frequency, digest_language,
                  digest_after_id, digest_sent_at
           FROM users
           WHERE digest_frequency != 'off' AND email != ''
             AND is_active = 1 AND deleted_at IS NULL"""
    )
    sent = 0
    for row in users:
        user = dict(row)
        # Naive local → aware: astimezone() reads it as server-local time.
        start = period_start(now_local, user["digest_frequency"], hour).astimezone(timezone.utc)
        if user["digest_sent_at"] and str(user["digest_sent_at"]) >= _sql_ts(start):
            continue
        newest = await newest_notification_id(db, user["id"])
        pages = await _collect(db, user)
        if pages:
            subject, text, html_body, headers = render_digest(
                pages, user["digest_frequency"], user["digest_language"], site, user["id"]
            )
            try:
                # Inside the try: one unusable stored address must not stop
                # the digests of everyone after it.
                msg = mailer.build_message(user["email"], subject, text, html_body, headers)
                await mailer.send_message(msg)
            except Exception as exc:
                logger.warning("Digest for user %s not sent: %s", user["id"], exc)
                continue
            sent += 1
        async with write_transaction(db):
            await db.execute(
                "UPDATE users SET digest_after_id = ?, digest_sent_at = ? WHERE id = ?",
                (newest, _sql_ts(now), user["id"]),
            )
    return sent


async def digest_loop() -> None:
    """Background task started from the app lifespan."""
    await asyncio.sleep(INITIAL_DELAY_SECONDS)
    while True:
        try:
            async with request_db_context():
                count = await send_due_digests(await get_db())
                if count:
                    logger.info("Sent %d email digest(s)", count)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Email digest check failed")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)
