"""內建導覽頁唯讀：內容和標題誰都不能改，移動、刪除、標籤、留言等照常。"""


async def _guide_page(client, db, title="Guide page", content="guide body"):
    r = await client.post("/api/pages", json={"title": title, "content_md": content})
    assert r.status_code == 201, r.text
    page = r.json()
    await db.execute("UPDATE pages SET is_guide = 1 WHERE id = ?", (page["id"],))
    await db.commit()
    return page


def _refused(r):
    assert r.status_code == 403, r.text
    assert r.json()["detail"]["error"] == "guide_page_read_only"


async def test_nobody_can_change_a_guide_page_s_content_or_title(admin_client, auth_client, db):
    page = await _guide_page(admin_client, db)

    for client in (admin_client, auth_client):
        for change in ({"content_md": "our notes"}, {"title": "Our title"}):
            _refused(await client.put(f"/api/pages/{page['slug']}", json={**change, "base_version": 1}))

    got = (await admin_client.get(f"/api/pages/{page['slug']}")).json()
    assert (got["title"], got["content_md"], got["version"]) == ("Guide page", "guide body", 1)


async def test_nobody_can_revert_a_guide_page(admin_client, db):
    r = await admin_client.post("/api/pages", json={"title": "Guide page", "content_md": "first"})
    slug = r.json()["slug"]
    await admin_client.put(f"/api/pages/{slug}", json={"content_md": "second", "base_version": 1})
    await db.execute("UPDATE pages SET is_guide = 1 WHERE slug = ?", (slug,))
    await db.commit()

    assert (await admin_client.get(f"/api/pages/{slug}/versions")).json()["is_guide"] is True
    _refused(await admin_client.post(f"/api/pages/{slug}/revert/1", json={"base_version": 2}))
    assert (await admin_client.get(f"/api/pages/{slug}")).json()["content_md"] == "second"


async def test_no_draft_or_editing_session_starts_on_a_guide_page(admin_client, db):
    page = await _guide_page(admin_client, db)

    _refused(await admin_client.put(
        f"/api/pages/{page['slug']}/draft",
        json={"title": "t", "content_md": "draft", "base_version": 1},
    ))
    _refused(await admin_client.post(f"/api/pages/{page['slug']}/editing"))
    assert (await admin_client.get(f"/api/pages/{page['slug']}/draft")).status_code == 404


async def test_a_guide_page_can_still_be_moved_shared_tagged_discussed_and_deleted(admin_client, db):
    parent = (await admin_client.post("/api/pages", json={"title": "Team", "content_md": ""})).json()
    page = await _guide_page(admin_client, db)
    slug = page["slug"]

    r = await admin_client.put(f"/api/pages/{slug}", json={"parent_id": parent["id"], "is_public": True})
    assert r.status_code == 200, r.text
    assert (r.json()["parent_id"], r.json()["is_public"]) == (parent["id"], True)
    r = await admin_client.patch(f"/api/pages/{slug}/move", json={"parent_id": None, "sort_order": 0})
    assert r.status_code == 200, r.text
    assert (await admin_client.post(f"/api/pages/{slug}/tags", json={"name": "handbook"})).status_code == 200
    assert (await admin_client.post(f"/api/pages/{slug}/comments", json={"content": "Nice"})).status_code == 201
    assert (await admin_client.delete(f"/api/pages/{slug}")).status_code == 200
    assert (await admin_client.post(f"/api/trash/{slug}/restore")).status_code == 200

    got = (await admin_client.get(f"/api/pages/{slug}")).json()
    assert (got["content_md"], got["version"]) == ("guide body", 1)


async def test_pages_and_the_tree_say_which_pages_are_guide_pages(admin_client, db):
    guide = await _guide_page(admin_client, db)
    own = (await admin_client.post("/api/pages", json={"title": "Ours", "content_md": ""})).json()

    assert (await admin_client.get(f"/api/pages/{guide['slug']}")).json()["is_guide"] is True
    assert (await admin_client.get(f"/api/pages/{own['slug']}")).json()["is_guide"] is False
    tree = {n["slug"]: n for n in (await admin_client.get("/api/pages/tree")).json()}
    assert tree[guide["slug"]]["is_guide"] is True
    assert tree[own["slug"]]["is_guide"] is False
