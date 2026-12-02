"""Regression tests for the 1.0 security review: page ACL edge cases."""
import io
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token
from app.config import settings
from app.main import app
from app.services.acl import invalidate_readable_cache, list_readable_page_ids, resolve_page_permission

CHAIN = 50


def _client(user: dict | None = None) -> AsyncClient:
    headers = {"Authorization": f"Bearer {create_token(user['id'], user['username'], user['role'])}"} if user else {}
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=headers)


async def _user(db, role="editor") -> dict:
    name = f"acl-{uuid.uuid4().hex[:8]}"
    cur = await db.execute("INSERT INTO users (username, password_hash, role) VALUES (?, 'x', ?)", (name, role))
    await db.commit()
    return {"id": cur.lastrowid, "username": name, "role": role}


async def _page(db, title, parent_id=None, created_by=None, content="") -> dict:
    slug = uuid.uuid4().hex[:8]
    cur = await db.execute(
        "INSERT INTO pages (slug, title, parent_id, created_by, content_md) VALUES (?, ?, ?, ?, ?)",
        (slug, title, parent_id, created_by, content),
    )
    await db.commit()
    return {"id": cur.lastrowid, "slug": slug}


async def _acl(db, page_id, principal_type, principal_id, permission):
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, ?, ?, ?)",
        (page_id, principal_type, principal_id, permission),
    )
    await db.commit()
    invalidate_readable_cache()


async def _chain_under(db, parent_id, depth, created_by=None) -> dict:
    page = None
    for i in range(depth):
        page = await _page(db, f"level {i + 1}", parent_id, created_by)
        parent_id = page["id"]
    return page


@pytest.fixture(autouse=True)
async def _clean(db):
    yield
    await db.execute("DELETE FROM page_acl")
    await db.execute("DELETE FROM group_members")
    await db.execute("DELETE FROM groups")
    await db.commit()
    invalidate_readable_cache()


# ── Deep nesting ───────────────────────────────────────────────────────────


async def test_a_restricted_page_stays_restricted_however_deep_it_is_nested(db):
    alice, bob = await _user(db), await _user(db)
    space = await _page(db, "restricted space")
    await _acl(db, space["id"], "user", alice["id"], "write")
    deep = await _chain_under(db, space["id"], CHAIN + 1)

    assert await resolve_page_permission(db, bob, deep["id"]) == "none"
    assert deep["id"] not in await list_readable_page_ids(db, bob)


async def test_moving_a_page_below_the_nesting_limit_is_refused(db):
    alice, bob = await _user(db), await _user(db)
    space = await _page(db, "space")
    await _acl(db, space["id"], "user", alice["id"], "write")
    bottom = await _chain_under(db, space["id"], CHAIN, created_by=alice["id"])
    secret = await _page(db, "secret", space["id"], content="kept inside the space")

    async with _client(alice) as c:
        r = await c.patch(f"/api/pages/{secret['slug']}/move", json={"parent_id": bottom["id"]})
    assert r.status_code >= 400
    async with _client(bob) as c:
        assert (await c.get(f"/api/pages/{secret['slug']}")).status_code == 404


async def test_creating_a_page_below_the_nesting_limit_is_refused(db):
    alice = await _user(db)
    bottom = await _chain_under(db, None, CHAIN + 1, created_by=alice["id"])
    async with _client(alice) as c:
        r = await c.post("/api/pages", json={"title": "too deep", "parent_id": bottom["id"]})
    assert r.status_code >= 400


# ── Group deletion ─────────────────────────────────────────────────────────


async def test_deleting_the_only_group_on_a_page_never_opens_the_page(db, admin_client):
    member, outsider = await _user(db), await _user(db)
    cur = await db.execute("INSERT INTO groups (name) VALUES (?)", (f"team-{uuid.uuid4().hex[:6]}",))
    group_id = cur.lastrowid
    await db.execute("INSERT INTO group_members (group_id, user_id) VALUES (?, ?)", (group_id, member["id"]))
    await db.commit()
    page = await _page(db, "team only")
    await _acl(db, page["id"], "group", group_id, "read")

    async with _client(outsider) as c:
        assert (await c.get(f"/api/pages/{page['slug']}")).status_code == 404
    assert (await admin_client.delete(f"/api/groups/{group_id}")).status_code == 409
    async with _client(outsider) as c:
        assert (await c.get(f"/api/pages/{page['slug']}")).status_code == 404


# ── Trash ──────────────────────────────────────────────────────────────────


async def test_trash_list_hides_pages_the_creator_can_no_longer_read(db, admin_client):
    alice, carol = await _user(db), await _user(db)
    async with _client(alice) as c:
        r = await c.post("/api/pages", json={"title": "mine at first", "content_md": "draft"})
        page = r.json()
    await _acl(db, page["id"], "user", carol["id"], "write")
    await db.execute("UPDATE pages SET content_md = 'SECRET-AFTER-REVOKE' WHERE id = ?", (page["id"],))
    await db.commit()
    assert (await admin_client.delete(f"/api/pages/{page['slug']}")).status_code in (200, 204)

    async with _client(alice) as c:
        items = (await c.get("/api/trash")).json()["items"]
    assert not any("SECRET-AFTER-REVOKE" in (i.get("content_md") or "") for i in items)


# ── Old-path redirects ─────────────────────────────────────────────────────


async def test_old_path_redirect_does_not_reveal_a_restricted_page(db, monkeypatch):
    monkeypatch.setattr(settings, "ANONYMOUS_READ", False)
    owner = await _user(db)
    page = await _page(db, "layoffs")
    await _acl(db, page["id"], "user", owner["id"], "read")
    path = f"hr/layoffs-{uuid.uuid4().hex[:6]}"
    await db.execute("INSERT INTO page_redirects (old_path, page_id) VALUES (?, ?)", (path, page["id"]))
    await db.commit()

    async with _client() as c:
        r = await c.get(f"/{path}", follow_redirects=False)
    assert page["slug"] not in r.headers.get("location", "")
    async with _client(owner) as c:
        r = await c.get(f"/{path}", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == f"/page/{page['slug']}"


# ── Media by reference ─────────────────────────────────────────────────────


async def test_mentioning_a_media_file_in_your_page_grants_no_access_to_it(db, admin_client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path))
    png = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                        "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
    r = await admin_client.post("/api/media/upload", files={"file": ("x.png", io.BytesIO(png), "image/png")})
    filename = r.json()["filename"]
    carol, mallory = await _user(db), await _user(db)
    private = await _page(db, "private", content=f"![x](/api/media/{filename})")
    await _acl(db, private["id"], "user", carol["id"], "read")
    from app.services.media_ref import parse_and_update_media_refs
    await parse_and_update_media_refs(db, private["id"], f"![x](/api/media/{filename})")
    await db.commit()

    async with _client(mallory) as c:
        assert (await c.get(f"/api/media/{filename}")).status_code == 404
        r = await c.post("/api/pages", json={"title": "mine", "content_md": f"![x](/api/media/{filename})"})
        assert r.status_code in (200, 201)
        assert (await c.get(f"/api/media/{filename}")).status_code == 404


async def test_exporting_your_page_does_not_inline_media_you_cannot_read(db, admin_client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_DIR", str(tmp_path))
    png = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                        "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
    r = await admin_client.post("/api/media/upload", files={"file": ("x.png", io.BytesIO(png), "image/png")})
    filename = r.json()["filename"]
    carol, mallory = await _user(db), await _user(db)
    private = await _page(db, "private export", content=f"![x](/api/media/{filename})")
    await _acl(db, private["id"], "user", carol["id"], "read")
    from app.services.media_ref import parse_and_update_media_refs
    await parse_and_update_media_refs(db, private["id"], f"![x](/api/media/{filename})")
    await db.commit()

    async with _client(mallory) as c:
        page = (await c.post("/api/pages", json={"title": "mine", "content_md": f"![x](/api/media/{filename})"})).json()
        r = await c.get(f"/api/export/page/{page['slug']}")
    assert r.status_code == 200
    assert "data:image/png;base64" not in r.text
