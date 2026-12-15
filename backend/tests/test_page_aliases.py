"""頁面的別名網址：好讀的網址或搬家前的舊網址，打開就 301 到頁面。"""
import pytest

from app.database import boot_db_context


async def _page(client, title, **extra):
    r = await client.post("/api/pages", json={"title": title, "content_md": "", **extra})
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture(autouse=True)
async def _clean_aliases():
    yield
    async with boot_db_context() as conn:
        await conn.execute("DELETE FROM page_redirects")
        await conn.commit()


async def test_an_alias_opens_the_page(admin_client):
    page = await _page(admin_client, "Folding cranes")

    r = await admin_client.post(f"/api/pages/{page['slug']}/aliases", json={"path": "/How-To-Fold/"})

    assert r.status_code == 201, r.text
    assert r.json() == {"path": "/how-to-fold"}
    assert (await admin_client.get(f"/api/pages/{page['slug']}/aliases")).json() == [{"path": "/how-to-fold"}]
    resp = await admin_client.get("/how-to-fold")
    assert resp.status_code == 301
    assert resp.headers["location"] == f"/page/{page['slug']}"


async def test_an_old_address_with_folders_and_an_extension_works_too(admin_client):
    page = await _page(admin_client, "Moved post")
    r = await admin_client.post(f"/api/pages/{page['slug']}/aliases", json={"path": "/2020/01/moved-post.html"})
    assert r.status_code == 201, r.text

    assert (await admin_client.get("/2020/01/moved-post.html")).status_code == 301


async def test_a_signed_out_visitor_follows_the_alias_of_a_public_page_only(admin_client, client):
    public = await _page(admin_client, "Shared", is_public=True)
    private = await _page(admin_client, "Internal")
    await admin_client.post(f"/api/pages/{public['slug']}/aliases", json={"path": "/shared-notes"})
    await admin_client.post(f"/api/pages/{private['slug']}/aliases", json={"path": "/internal-notes"})

    resp = await client.get("/shared-notes")
    assert resp.status_code == 301
    assert resp.headers["location"] == f"/page/{public['slug']}"
    assert (await client.get("/internal-notes")).status_code != 301


async def test_an_alias_belongs_to_one_page(admin_client):
    first = await _page(admin_client, "First")
    second = await _page(admin_client, "Second")
    await admin_client.post(f"/api/pages/{first['slug']}/aliases", json={"path": "/taken"})

    r = await admin_client.post(f"/api/pages/{second['slug']}/aliases", json={"path": "/TAKEN"})

    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "alias_taken"


@pytest.mark.parametrize("path,code", [
    ("/search", "alias_reserved"),
    ("/page/abc", "alias_reserved"),
    ("/sitemap.xml", "alias_reserved"),
    ("/", "alias_invalid"),
    ("/a/../b", "alias_invalid"),
    ("/a//b", "alias_invalid"),
    ("/a?b=1", "alias_invalid"),
    ("/a#b", "alias_invalid"),
    ("/" + "x" * 201, "alias_invalid"),
])
async def test_an_alias_must_be_a_free_plain_path(admin_client, path, code):
    page = await _page(admin_client, "Somewhere")

    r = await admin_client.post(f"/api/pages/{page['slug']}/aliases", json={"path": path})

    assert r.status_code == 400, r.text
    assert r.json()["detail"]["code"] == code


async def test_managing_aliases_needs_manage_permission(admin_client, auth_client):
    page = await _page(admin_client, "Not yours")

    r = await auth_client.post(f"/api/pages/{page['slug']}/aliases", json={"path": "/mine"})

    assert r.status_code == 403


async def test_a_removed_alias_stops_working(admin_client):
    page = await _page(admin_client, "Short lived")
    await admin_client.post(f"/api/pages/{page['slug']}/aliases", json={"path": "/brief"})

    r = await admin_client.delete(f"/api/pages/{page['slug']}/aliases", params={"path": "/brief"})

    assert r.status_code == 204
    assert (await admin_client.get(f"/api/pages/{page['slug']}/aliases")).json() == []
    assert (await admin_client.get("/brief")).status_code != 301
    missing = await admin_client.delete(f"/api/pages/{page['slug']}/aliases", params={"path": "/brief"})
    assert missing.status_code == 404
