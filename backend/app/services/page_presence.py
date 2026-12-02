"""Who has a page open in the editor, for the "someone is editing" notice.

Kept in memory: JustWiki runs as a single worker, and presence only needs to
outlive a heartbeat, not a restart. The editor sends a heartbeat every
HEARTBEAT_SECONDS and says goodbye when it closes; an entry with no heartbeat
for TTL_SECONDS (a crashed tab, a lost connection) counts as gone.
"""
import time
from dataclasses import dataclass
from typing import Optional

HEARTBEAT_SECONDS = 20
TTL_SECONDS = 60


@dataclass(frozen=True)
class Editing:
    user_id: int
    since: float
    last_seen: float


# page_id -> user_id -> Editing
_editing: dict[int, dict[int, Editing]] = {}


def reset() -> None:
    _editing.clear()


def _clock(now: Optional[float]) -> float:
    return time.time() if now is None else now


def touch(page_id: int, user_id: int, now: Optional[float] = None) -> None:
    now = _clock(now)
    page = _editing.setdefault(page_id, {})
    previous = page.get(user_id)
    since = previous.since if previous and now - previous.last_seen <= TTL_SECONDS else now
    page[user_id] = Editing(user_id, since, now)


def leave(page_id: int, user_id: int) -> None:
    page = _editing.get(page_id)
    if page is None:
        return
    page.pop(user_id, None)
    if not page:
        del _editing[page_id]


def editors(page_id: int, exclude_user_id: Optional[int], now: Optional[float] = None) -> list[Editing]:
    """Live editors of the page, earliest first, expiring stale entries."""
    now = _clock(now)
    page = _editing.get(page_id)
    if page is None:
        return []
    for user_id in [u for u, e in page.items() if now - e.last_seen > TTL_SECONDS]:
        del page[user_id]
    if not page:
        del _editing[page_id]
        return []
    live = [e for e in page.values() if e.user_id != exclude_user_id]
    return sorted(live, key=lambda e: e.since)
