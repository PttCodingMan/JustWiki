"""API tokens limited to a page subtree (root_slug): writes stay inside the
subtree, reads still follow the owner's ACL."""
import pytest
from httpx import AsyncClient, ASGITransport

from app.main import app
from app.services.acl import invalidate_readable_cache


def _token_client(token: str) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )


async def _create_page(client: AsyncClient, title: str, parent_id=None) -> dict:
    r = await client.post(
        "/api/pages", json={"title": title, "content_md": "body", "parent_id": parent_id}
    )
    assert r.status_code == 201, r.text
    return r.json()


async def _root_token(client: AsyncClient, root_slug: str, name: str = "agent") -> str:
    r = await client.post("/api/auth/tokens", json={"name": name, "root_slug": root_slug})
    assert r.status_code == 201, r.text
    return r.json()["token"]


@pytest.fixture
async def tree(auth_client):
    root = await _create_page(auth_client, "Agent space")
    child = await _create_page(auth_client, "Agent notes", parent_id=root["id"])
    outside = await _create_page(auth_client, "Team handbook")
    return {"root": root, "child": child, "outside": outside}


@pytest.mark.asyncio
async def test_token_with_root_shows_the_root_on_create_and_list(auth_client, tree):
    r = await auth_client.post(
        "/api/auth/tokens", json={"name": "listed-agent", "root_slug": tree["root"]["slug"]}
    )
    assert r.status_code == 201, r.text
    assert r.json()["root_slug"] == tree["root"]["slug"]
    assert r.json()["root_title"] == "Agent space"

    listed = (await auth_client.get("/api/auth/tokens")).json()
    agent = next(t for t in listed if t["name"] == "listed-agent")
    assert agent["root_slug"] == tree["root"]["slug"]
    assert agent["root_title"] == "Agent space"
    assert agent["root_page_id"] == tree["root"]["id"]


@pytest.mark.asyncio
async def test_token_without_root_lists_no_root(auth_client):
    await auth_client.post("/api/auth/tokens", json={"name": "unrooted"})
    listed = (await auth_client.get("/api/auth/tokens")).json()
    plain = next(t for t in listed if t["name"] == "unrooted")
    assert plain["root_page_id"] is None
    assert plain["root_slug"] is None
    assert plain["root_title"] is None


@pytest.mark.asyncio
async def test_token_can_edit_pages_inside_its_root(auth_client, tree):
    token = await _root_token(auth_client, tree["root"]["slug"])
    async with _token_client(token) as tc:
        for page in (tree["root"], tree["child"]):
            r = await tc.put(
                f"/api/pages/{page['slug']}", json={"content_md": "edited", "base_version": 1}
            )
            assert r.status_code == 200, r.text


@pytest.mark.asyncio
async def test_token_reads_but_cannot_edit_pages_outside_its_root(auth_client, tree):
    slug = tree["outside"]["slug"]
    token = await _root_token(auth_client, tree["root"]["slug"])
    async with _token_client(token) as tc:
        assert (await tc.get(f"/api/pages/{slug}")).status_code == 200
        perm = await tc.get(f"/api/pages/{slug}/my-permission")
        assert perm.json()["permission"] == "read"
        r = await tc.put(f"/api/pages/{slug}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 403
        r = await tc.post(f"/api/pages/{slug}/tags", json={"name": "graffiti"})
        assert r.status_code == 403
        r = await tc.post(f"/api/pages/{slug}/comments", json={"content": "hi"})
        assert r.status_code == 403
        assert (await tc.delete(f"/api/pages/{slug}")).status_code == 403


@pytest.mark.asyncio
async def test_token_creates_pages_only_inside_its_root(auth_client, tree):
    token = await _root_token(auth_client, tree["root"]["slug"])
    async with _token_client(token) as tc:
        r = await tc.post("/api/pages", json={"title": "Inside", "parent_id": tree["child"]["id"]})
        assert r.status_code == 201, r.text
        r = await tc.post("/api/pages", json={"title": "Elsewhere", "parent_id": tree["outside"]["id"]})
        assert r.status_code == 403
        r = await tc.post("/api/pages", json={"title": "Top level"})
        assert r.status_code == 403


@pytest.mark.asyncio
async def test_token_cannot_move_pages_out_of_its_root(auth_client, tree):
    token = await _root_token(auth_client, tree["root"]["slug"])
    child_slug = tree["child"]["slug"]
    async with _token_client(token) as tc:
        r = await tc.patch(f"/api/pages/{child_slug}/move", json={"parent_id": tree["outside"]["id"]})
        assert r.status_code == 403
        r = await tc.patch(f"/api/pages/{child_slug}/move", json={"parent_id": None})
        assert r.status_code == 403
        r = await tc.put(f"/api/pages/{child_slug}", json={"parent_id": None})
        assert r.status_code == 403
        sibling = await tc.post("/api/pages", json={"title": "Sibling", "parent_id": tree["root"]["id"]})
        r = await tc.patch(f"/api/pages/{child_slug}/move", json={"parent_id": sibling.json()["id"]})
        assert r.status_code == 200, r.text


@pytest.mark.asyncio
async def test_moving_the_root_keeps_the_limit(auth_client, tree):
    token = await _root_token(auth_client, tree["root"]["slug"])
    r = await auth_client.patch(
        f"/api/pages/{tree['root']['slug']}/move", json={"parent_id": tree["outside"]["id"]}
    )
    assert r.status_code == 200, r.text
    async with _token_client(token) as tc:
        r = await tc.put(f"/api/pages/{tree['child']['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 200, r.text
        r = await tc.put(f"/api/pages/{tree['outside']['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 403


@pytest.mark.asyncio
async def test_root_must_be_a_live_page(auth_client, tree):
    r = await auth_client.post("/api/auth/tokens", json={"name": "agent", "root_slug": "nosuchpg"})
    assert r.status_code == 400
    assert (await auth_client.delete(f"/api/pages/{tree['root']['slug']}")).status_code == 200
    r = await auth_client.post(
        "/api/auth/tokens", json={"name": "agent", "root_slug": tree["root"]["slug"]}
    )
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_root_needs_write_access(auth_client, admin_client, auth_user, db):
    hidden = await _create_page(admin_client, "Admins only")
    readonly = await _create_page(admin_client, "Read only")
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'manage')",
        (hidden["id"], 999999),
    )
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'read')",
        (readonly["id"], auth_user["user"]["id"]),
    )
    await db.commit()
    invalidate_readable_cache()

    # A page the caller cannot read is reported like a missing one.
    r = await auth_client.post("/api/auth/tokens", json={"name": "agent", "root_slug": hidden["slug"]})
    assert r.status_code == 400
    r = await auth_client.post("/api/auth/tokens", json={"name": "agent", "root_slug": readonly["slug"]})
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_admin_token_with_root_acts_as_an_editor(admin_client):
    root = await _create_page(admin_client, "Admin agent space")
    outside = await _create_page(admin_client, "Admin handbook")
    token = await _root_token(admin_client, root["slug"])
    async with _token_client(token) as tc:
        assert (await tc.get("/api/users")).status_code == 403
        assert (await tc.get("/api/dashboard/stats")).status_code == 403
        r = await tc.put(f"/api/pages/{root['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 200, r.text
        r = await tc.put(f"/api/pages/{outside['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 403


@pytest.mark.asyncio
async def test_trashing_the_root_blocks_writes_until_restored(auth_client, tree):
    token = await _root_token(auth_client, tree["root"]["slug"])
    root_slug = tree["root"]["slug"]
    assert (await auth_client.delete(f"/api/pages/{root_slug}")).status_code == 200
    async with _token_client(token) as tc:
        r = await tc.put(f"/api/pages/{tree['child']['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 404
        r = await tc.post("/api/pages", json={"title": "New", "parent_id": tree["root"]["id"]})
        assert r.status_code == 400
        assert (await auth_client.post(f"/api/trash/{root_slug}/restore")).status_code == 200
        r = await tc.put(f"/api/pages/{tree['child']['slug']}", json={"content_md": "x", "base_version": 1})
        assert r.status_code == 200, r.text


@pytest.mark.asyncio
async def test_purging_the_root_revokes_the_token(auth_client, admin_client, tree, db):
    token = await _root_token(auth_client, tree["root"]["slug"], name="purged-root-agent")
    root_slug = tree["root"]["slug"]
    assert (await auth_client.delete(f"/api/pages/{root_slug}")).status_code == 200
    assert (await admin_client.delete(f"/api/trash/{root_slug}")).status_code == 204
    async with _token_client(token) as tc:
        assert (await tc.get("/api/auth/me")).status_code == 401
    listed = (await auth_client.get("/api/auth/tokens")).json()
    agent = next(t for t in listed if t["name"] == "purged-root-agent")
    assert agent["revoked_at"] is not None
    assert agent["root_page_id"] == tree["root"]["id"]
    assert agent["root_slug"] is None
