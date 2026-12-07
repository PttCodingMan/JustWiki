"""Diagram ACL gates (via the owning page) and SVG endpoint; version diff
and not-found paths."""
import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_token, hash_password
from app.main import app


async def _user(db, username, role):
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, ?)",
        (username, hash_password("pw"), role),
    )
    await db.commit()
    rows = await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,))
    uid = rows[0]["id"]
    client = AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {create_token(uid, username, role)}"},
    )
    return uid, client


@pytest.fixture
async def world(admin_client, admin_user, db):
    """open page (default ACL), restricted page readable by `reader` only,
    and three non-admin clients: editor (no access to restricted),
    reader (read on restricted), viewer."""
    _, editor = await _user(db, "cov-dia-editor", "editor")
    reader_id, reader = await _user(db, "cov-dia-reader", "editor")
    _, viewer = await _user(db, "cov-dia-viewer", "viewer")

    open_page = (await admin_client.post(
        "/api/pages", json={"title": "cov-dia-open", "content_md": "o"}
    )).json()
    secret = (await admin_client.post(
        "/api/pages", json={"title": "cov-dia-secret", "content_md": "s"}
    )).json()
    acl = await admin_client.put(
        f"/api/pages/{secret['slug']}/acl",
        json={"rows": [
            {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
            {"principal_type": "user", "principal_id": reader_id, "permission": "read"},
        ]},
    )
    assert acl.status_code == 200, acl.text

    async def diagram(page_id, name, svg=None):
        res = await admin_client.post(
            "/api/diagrams", json={"name": name, "xml_data": "<x/>", "page_id": page_id}
        )
        assert res.status_code == 201, res.text
        did = res.json()["id"]
        if svg is not None:
            r = await admin_client.put(f"/api/diagrams/{did}", json={"svg_cache": svg})
            assert r.status_code == 200
        return did

    ctx = {
        "open": open_page, "secret": secret,
        "editor": editor, "reader": reader, "viewer": viewer,
        "diagram": diagram,
    }
    try:
        yield ctx
    finally:
        for c in (editor, reader, viewer):
            await c.aclose()
        for slug in (open_page["slug"], secret["slug"]):
            await admin_client.delete(f"/api/pages/{slug}")
        await db.execute(
            "DELETE FROM page_acl WHERE principal_type = 'user' AND principal_id = ?",
            (reader_id,),
        )
        await db.execute(
            "DELETE FROM users WHERE username IN ('cov-dia-editor', 'cov-dia-reader', 'cov-dia-viewer')"
        )
        await db.commit()


@pytest.mark.asyncio
async def test_read_gates_follow_owning_page(world, admin_client):
    secret_d = await world["diagram"](world["secret"]["id"], "cov-secret-d")
    orphan_d = await world["diagram"](None, "cov-orphan-d")

    assert (await world["editor"].get(f"/api/diagrams/{secret_d}")).status_code == 404
    assert (await world["reader"].get(f"/api/diagrams/{secret_d}")).status_code == 200
    # Orphans are admin-only.
    assert (await world["editor"].get(f"/api/diagrams/{orphan_d}")).status_code == 404
    assert (await admin_client.get(f"/api/diagrams/{orphan_d}")).status_code == 200

    # Per-page listing is gated too.
    res = await world["editor"].get(f"/api/diagrams/page/{world['secret']['id']}")
    assert res.status_code == 404
    res = await world["reader"].get(f"/api/diagrams/page/{world['secret']['id']}")
    assert [d["id"] for d in res.json()] == [secret_d]


@pytest.mark.asyncio
async def test_list_hides_unreadable_referencing_pages(world, admin_client):
    did = await world["diagram"](world["open"]["id"], "cov-shared-d")
    secret_d = await world["diagram"](world["secret"]["id"], "cov-hidden-d")
    # Both pages reference the open page's diagram.
    for page in (world["open"], world["secret"]):
        cur = (await admin_client.get(f"/api/pages/{page['slug']}")).json()
        r = await admin_client.put(
            f"/api/pages/{page['slug']}",
            json={"content_md": f"::drawio[{did}]", "base_version": cur["version"]},
        )
        assert r.status_code == 200, r.text

    items = {d["id"]: d for d in (await world["editor"].get("/api/diagrams")).json()}
    assert secret_d not in items
    assert [p["id"] for p in items[did]["referenced_pages"]] == [world["open"]["id"]]
    assert items[did]["reference_count"] == 1

    admin_items = {d["id"]: d for d in (await admin_client.get("/api/diagrams")).json()}
    assert admin_items[did]["reference_count"] == 2


@pytest.mark.asyncio
async def test_create_gates(world):
    editor, reader, viewer = world["editor"], world["reader"], world["viewer"]
    body = {"name": "n", "xml_data": "<x/>"}

    res = await viewer.post("/api/diagrams", json={**body, "page_id": world["open"]["id"]})
    assert res.status_code == 403
    res = await editor.post("/api/diagrams", json=body)
    assert res.status_code == 403
    assert "without a page" in res.json()["detail"]
    res = await editor.post("/api/diagrams", json={**body, "page_id": world["secret"]["id"]})
    assert res.status_code == 404
    res = await reader.post("/api/diagrams", json={**body, "page_id": world["secret"]["id"]})
    assert res.status_code == 403
    assert "write permission" in res.json()["detail"]


@pytest.mark.asyncio
async def test_update_gates(world, admin_client):
    open_d = await world["diagram"](world["open"]["id"], "cov-open-d")
    secret_d = await world["diagram"](world["secret"]["id"], "cov-secret-d2")
    editor, reader, viewer = world["editor"], world["reader"], world["viewer"]

    assert (await viewer.put(f"/api/diagrams/{open_d}", json={"name": "v"})).status_code == 403
    # Read-only on the owning page → 403.
    res = await reader.put(f"/api/diagrams/{secret_d}", json={"name": "r"})
    assert res.status_code == 403
    # Detaching to an orphan is admin-only.
    res = await editor.put(f"/api/diagrams/{open_d}", json={"page_id": None})
    assert res.status_code == 403
    assert "detach" in res.json()["detail"]
    # Moving into a page the caller can't see / can only read.
    res = await editor.put(f"/api/diagrams/{open_d}", json={"page_id": world["secret"]["id"]})
    assert res.status_code == 404
    res = await reader.put(f"/api/diagrams/{open_d}", json={"page_id": world["secret"]["id"]})
    assert res.status_code == 403
    # An empty body is a no-op that still returns the diagram.
    res = await editor.put(f"/api/diagrams/{open_d}", json={})
    assert res.status_code == 200 and res.json()["name"] == "cov-open-d"
    # Admin may detach.
    res = await admin_client.put(f"/api/diagrams/{open_d}", json={"page_id": None})
    assert res.status_code == 200 and res.json()["page_id"] is None


@pytest.mark.asyncio
async def test_svg_endpoint(world, admin_client):
    svg = "<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>"
    with_svg = await world["diagram"](world["open"]["id"], "cov-svg-d", svg=svg)
    without = await world["diagram"](world["open"]["id"], "cov-nosvg-d")
    secret_svg = await world["diagram"](world["secret"]["id"], "cov-secret-svg", svg=svg)

    res = await world["editor"].get(f"/api/diagrams/{with_svg}/svg")
    assert res.status_code == 200
    assert res.text == svg
    assert res.headers["content-type"].startswith("image/svg+xml")
    assert res.headers["content-security-policy"].startswith("default-src 'none'")
    assert res.headers["x-content-type-options"] == "nosniff"

    res = await world["editor"].get(f"/api/diagrams/{without}/svg")
    assert res.status_code == 404
    assert res.json()["detail"] == "This diagram has no SVG preview yet. Open it in the page editor and save it to create one."
    assert (await world["editor"].get(f"/api/diagrams/{secret_svg}/svg")).status_code == 404
    assert (await admin_client.get("/api/diagrams/99999999/svg")).status_code == 404


# ── Versions ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_version_diff_and_missing_versions(auth_client):
    created = await auth_client.post(
        "/api/pages", json={"title": "cov-diff", "content_md": "line one\nline two\n"}
    )
    slug = created.json()["slug"]
    r = await auth_client.put(
        f"/api/pages/{slug}",
        json={"title": "cov-diff v2", "content_md": "line one\nline 2\n", "base_version": 1},
    )
    assert r.status_code == 200
    r = await auth_client.put(
        f"/api/pages/{slug}",
        json={"content_md": "line one\nline 2\nline three\n", "base_version": 2},
    )
    assert r.status_code == 200

    res = await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 1, "v2": 2})
    assert res.status_code == 200
    body = res.json()
    assert body["v1"] == {"num": 1, "title": "cov-diff", "content_md": "line one\nline two\n"}
    assert body["v2"]["num"] == 2 and body["v2"]["title"] == "cov-diff v2"
    assert body["diff"].startswith("--- v1\n+++ v2\n")
    assert "-line two\n" in body["diff"] and "+line 2\n" in body["diff"]

    # Identical versions → empty diff.
    same = await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 2, "v2": 2})
    assert same.json()["diff"] == ""

    for params in ({"v1": 1, "v2": 99}, {"v1": 99, "v2": 1}):
        res = await auth_client.get(f"/api/pages/{slug}/diff", params=params)
        assert res.status_code == 404
    assert (await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 1})).status_code == 422

    assert (await auth_client.get(f"/api/pages/{slug}/versions/99")).status_code == 404
    res = await auth_client.post(f"/api/pages/{slug}/revert/99", json={"base_version": 3})
    assert res.status_code == 404
    # Page untouched by the failed revert.
    page = (await auth_client.get(f"/api/pages/{slug}")).json()
    assert page["version"] == 3
