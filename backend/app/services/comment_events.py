"""Tells the open comment lists of a page that its discussion changed.

Kept in memory: JustWiki runs as a single worker (as `page_presence.py`
relies on too). A signal carries nothing but "changed"; each reader then
re-reads the list through the ACL-checked GET, so this module never has to
decide who may see a comment.
"""
import asyncio
from collections.abc import Iterator
from contextlib import contextmanager, suppress

_CLOSING = object()


class Subscription:
    def __init__(self) -> None:
        # One pending signal is enough: the reader re-reads the whole list,
        # so a burst of changes collapses into a single refresh.
        self._queue: asyncio.Queue = asyncio.Queue(maxsize=1)

    async def next_change(self) -> bool:
        """Wait for the next change; False once the stream has to close."""
        return await self._queue.get() is not _CLOSING

    def _notify(self) -> None:
        with suppress(asyncio.QueueFull):
            self._queue.put_nowait(None)

    def _close(self) -> None:
        # Closing wins over a pending change.
        with suppress(asyncio.QueueEmpty):
            self._queue.get_nowait()
        self._queue.put_nowait(_CLOSING)


# page_id -> one subscription per open stream
_subscribers: dict[int, set[Subscription]] = {}


@contextmanager
def subscribe(page_id: int) -> Iterator[Subscription]:
    subscription = Subscription()
    _subscribers.setdefault(page_id, set()).add(subscription)
    try:
        yield subscription
    finally:
        subscriptions = _subscribers.get(page_id)
        if subscriptions is not None:
            subscriptions.discard(subscription)
            if not subscriptions:
                del _subscribers[page_id]


def publish(page_id: int) -> None:
    for subscription in _subscribers.get(page_id, ()):
        subscription._notify()


def close_all() -> None:
    """End every open stream: the server waits for open responses before it
    stops, and a stream never finishes by itself."""
    for subscriptions in _subscribers.values():
        for subscription in subscriptions:
            subscription._close()


def subscriber_count(page_id: int) -> int:
    return len(_subscribers.get(page_id, ()))
