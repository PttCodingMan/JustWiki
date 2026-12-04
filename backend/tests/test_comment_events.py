"""The live comment stream: readers of a page hear that its discussion changed.

httpx's ASGITransport collects the whole response before returning, so an
endless event stream needs a real server; these tests run uvicorn in the
test's own event loop and read the stream over a socket.
"""
import asyncio
import signal

import pytest
import uvicorn
from httpx import AsyncClient

from app.config import settings
from app.main import app
from app.services import comment_events

EVENT_TIMEOUT = 3


@pytest.fixture
async def live_server():
    config = uvicorn.Config(app, host="127.0.0.1", port=0, lifespan="off", log_level="warning")
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        await task


def _client(base_url, token=None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return AsyncClient(base_url=base_url, headers=headers, timeout=EVENT_TIMEOUT)


async def _next_event(lines) -> str | None:
    """The name of the next event a browser's EventSource would dispatch, or
    None once the stream ends.

    Follows the dispatch rule of the SSE spec: a block without a `data`
    line (a keep-alive comment, or an event with only a name) is dropped.
    """
    name, has_data = None, False
    async for line in lines:
        if line.startswith("event:"):
            name = line.split(":", 1)[1].strip()
        elif line == "data" or line.startswith("data:"):
            has_data = True
        elif line == "":
            if has_data:
                return name or "message"
            name, has_data = None, False
    return None


async def _expect_event(lines, expected: str):
    assert await asyncio.wait_for(_next_event(lines), EVENT_TIMEOUT) == expected


async def _make_page(client) -> dict:
    res = await client.post("/api/pages", json={"title": "Live", "content_md": "body"})
    assert res.status_code in (200, 201)
    return res.json()


async def _wait_for_subscribers(page_id: int, count: int):
    for _ in range(300):
        if comment_events.subscriber_count(page_id) == count:
            return
        await asyncio.sleep(0.01)
    assert comment_events.subscriber_count(page_id) == count


@pytest.mark.asyncio
async def test_reader_hears_every_kind_of_comment_change(live_server, auth_client, admin_user):
    page = await _make_page(auth_client)
    slug = page["slug"]
    base = f"/api/pages/{slug}/comments"

    async with _client(live_server, admin_user["token"]) as reader:
        async with reader.stream("GET", f"{base}/events") as stream:
            assert stream.status_code == 200
            assert stream.headers["content-type"].startswith("text/event-stream")
            lines = stream.aiter_lines()
            await _expect_event(lines, "ready")

            created = await auth_client.post(base, json={"content": "first"})
            await _expect_event(lines, "changed")
            root_id = created.json()["id"]

            await auth_client.post(base, json={"content": "reply", "parent_id": root_id})
            await _expect_event(lines, "changed")

            await auth_client.put(f"{base}/{root_id}", json={"content": "edited"})
            await _expect_event(lines, "changed")

            await auth_client.post(f"{base}/{root_id}/resolve")
            await _expect_event(lines, "changed")

            await auth_client.delete(f"{base}/{root_id}/resolve")
            await _expect_event(lines, "changed")

            await auth_client.delete(f"{base}/{root_id}")
            await _expect_event(lines, "changed")


@pytest.mark.asyncio
async def test_changes_on_another_page_stay_quiet(live_server, auth_client, admin_user):
    watched = await _make_page(auth_client)
    other = await _make_page(auth_client)

    async with _client(live_server, admin_user["token"]) as reader:
        async with reader.stream("GET", f"/api/pages/{watched['slug']}/comments/events") as stream:
            lines = stream.aiter_lines()
            await _expect_event(lines, "ready")

            await auth_client.post(f"/api/pages/{other['slug']}/comments", json={"content": "elsewhere"})
            await auth_client.post(f"/api/pages/{watched['slug']}/comments", json={"content": "here"})
            # The first event after both posts is the watched page's.
            await _expect_event(lines, "changed")
            assert comment_events.subscriber_count(other["id"]) == 0


@pytest.mark.asyncio
async def test_closing_the_stream_drops_the_subscription(live_server, auth_client, admin_user):
    page = await _make_page(auth_client)

    async with _client(live_server, admin_user["token"]) as reader:
        async with reader.stream("GET", f"/api/pages/{page['slug']}/comments/events") as stream:
            await _expect_event(stream.aiter_lines(), "ready")
            assert comment_events.subscriber_count(page["id"]) == 1

    await _wait_for_subscribers(page["id"], 0)


@pytest.mark.asyncio
async def test_stream_needs_read_permission(auth_client, admin_client, admin_user):
    page = await _make_page(admin_client)
    res = await admin_client.put(f"/api/pages/{page['slug']}/acl", json={
        "rows": [{"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"}],
    })
    assert res.status_code == 200

    res = await auth_client.get(f"/api/pages/{page['slug']}/comments/events")
    assert res.status_code == 404


@pytest.mark.asyncio
async def test_stream_ends_once_the_reader_loses_access(live_server, auth_user, admin_client, admin_user):
    page = await _make_page(admin_client)
    slug = page["slug"]

    async with _client(live_server, auth_user["token"]) as reader:
        async with reader.stream("GET", f"/api/pages/{slug}/comments/events") as stream:
            lines = stream.aiter_lines()
            await _expect_event(lines, "ready")

            res = await admin_client.put(f"/api/pages/{slug}/acl", json={
                "rows": [{"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"}],
            })
            assert res.status_code == 200
            await admin_client.post(f"/api/pages/{slug}/comments", json={"content": "private now"})

            assert await asyncio.wait_for(_next_event(lines), EVENT_TIMEOUT) is None

    await _wait_for_subscribers(page["id"], 0)


@pytest.mark.asyncio
async def test_guest_can_follow_an_open_page_when_anonymous_read_is_on(
    live_server, auth_client, monkeypatch
):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", True)
    page = await _make_page(auth_client)

    async with _client(live_server) as guest:
        async with guest.stream("GET", f"/api/pages/{page['slug']}/comments/events") as stream:
            assert stream.status_code == 200
            lines = stream.aiter_lines()
            await _expect_event(lines, "ready")
            await auth_client.post(f"/api/pages/{page['slug']}/comments", json={"content": "hello"})
            await _expect_event(lines, "changed")


@pytest.mark.asyncio
async def test_stream_refuses_guests_when_anonymous_read_is_off(auth_client, client, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", False)
    page = await _make_page(auth_client)
    res = await client.get(f"/api/pages/{page['slug']}/comments/events")
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_closing_all_streams_ends_them(live_server, auth_client, admin_user):
    page = await _make_page(auth_client)

    async with _client(live_server, admin_user["token"]) as reader:
        async with reader.stream("GET", f"/api/pages/{page['slug']}/comments/events") as stream:
            lines = stream.aiter_lines()
            await _expect_event(lines, "ready")
            comment_events.close_all()
            assert await asyncio.wait_for(_next_event(lines), EVENT_TIMEOUT) is None

    await _wait_for_subscribers(page["id"], 0)


@pytest.mark.asyncio
async def test_exit_signal_ends_streams_and_reaches_the_server(live_server, auth_client, admin_user):
    """The server waits for open responses before it stops, and a stream
    never finishes by itself, so the exit signal has to end them first."""
    from app.main import end_comment_streams_on_exit

    server_heard = []
    previous = signal.signal(signal.SIGTERM, lambda signum, frame: server_heard.append(signum))
    try:
        page = await _make_page(auth_client)
        with end_comment_streams_on_exit():
            async with _client(live_server, admin_user["token"]) as reader:
                async with reader.stream("GET", f"/api/pages/{page['slug']}/comments/events") as stream:
                    lines = stream.aiter_lines()
                    await _expect_event(lines, "ready")
                    signal.raise_signal(signal.SIGTERM)
                    assert await asyncio.wait_for(_next_event(lines), EVENT_TIMEOUT) is None
        assert server_heard == [signal.SIGTERM]
    finally:
        signal.signal(signal.SIGTERM, previous)
