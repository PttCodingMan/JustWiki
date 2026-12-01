"""Deleting a page takes its whole subtree to the trash as one item."""
import pytest


async def _create(client, title, parent=None, body="body"):
    payload = {"title": title, "content_md": body}
    if parent is not None:
        payload["parent_id"] = parent["id"]
    res = await client.post("/api/pages", json=payload)
    assert res.status_code in (200, 201), res.text
    return res.json()


async def _tree(client, prefix):
    """root → child → grandchild, with distinct searchable words."""
    root = await _create(client, f"{prefix} Root", body=f"{prefix}rootword")
    child = await _create(client, f"{prefix} Child", root, body=f"{prefix}childword")
    grandchild = await _create(client, f"{prefix} Grandchild", child, body=f"{prefix}grandword")
    return root, child, grandchild


async def _trash_items(client):
    res = await client.get("/api/trash")
    assert res.status_code == 200
    return {item["slug"]: item for item in res.json()["items"]}


@pytest.mark.asyncio
async def test_deleting_a_page_trashes_its_whole_subtree(auth_client):
    root, child, grandchild = await _tree(auth_client, "Subdel")

    res = await auth_client.delete(f"/api/pages/{root['slug']}")
    assert res.status_code == 200

    for page in (root, child, grandchild):
        assert (await auth_client.get(f"/api/pages/{page['slug']}")).status_code == 404

    tree = (await auth_client.get("/api/pages/tree")).json()
    assert {n["slug"] for n in tree}.isdisjoint({child["slug"], grandchild["slug"]})

    res = await auth_client.get("/api/search", params={"q": "Subdelgrandword"})
    assert res.json()["results"] == []


@pytest.mark.asyncio
async def test_trash_lists_a_deleted_tree_as_one_item_with_its_subpage_count(auth_client):
    root, child, grandchild = await _tree(auth_client, "Subcount")
    await auth_client.delete(f"/api/pages/{root['slug']}")

    items = await _trash_items(auth_client)
    assert items[root["slug"]]["descendant_count"] == 2
    assert child["slug"] not in items
    assert grandchild["slug"] not in items


@pytest.mark.asyncio
async def test_a_deleted_page_without_subpages_has_no_descendants(auth_client):
    page = await _create(auth_client, "Subsingle")
    await auth_client.delete(f"/api/pages/{page['slug']}")

    items = await _trash_items(auth_client)
    assert items[page["slug"]]["descendant_count"] == 0


@pytest.mark.asyncio
async def test_restoring_a_tree_restores_every_page_in_its_place(auth_client):
    root, child, grandchild = await _tree(auth_client, "Subrestore")
    await auth_client.delete(f"/api/pages/{root['slug']}")

    res = await auth_client.post(f"/api/trash/{root['slug']}/restore")
    assert res.status_code == 200

    restored_child = (await auth_client.get(f"/api/pages/{child['slug']}")).json()
    restored_grandchild = (await auth_client.get(f"/api/pages/{grandchild['slug']}")).json()
    assert restored_child["parent_id"] == root["id"]
    assert restored_grandchild["parent_id"] == child["id"]

    res = await auth_client.get("/api/search", params={"q": "Subrestoregrandword"})
    assert [r["slug"] for r in res.json()["results"]] == [grandchild["slug"]]

    items = await _trash_items(auth_client)
    assert items.keys().isdisjoint({root["slug"], child["slug"], grandchild["slug"]})


@pytest.mark.asyncio
async def test_a_page_deleted_with_its_tree_cannot_be_restored_alone(auth_client):
    root, child, _ = await _tree(auth_client, "Subalone")
    await auth_client.delete(f"/api/pages/{root['slug']}")

    res = await auth_client.post(f"/api/trash/{child['slug']}/restore")
    assert res.status_code == 409
    assert (await auth_client.get(f"/api/pages/{child['slug']}")).status_code == 404


@pytest.mark.asyncio
async def test_purging_a_tree_removes_every_page_in_it(db, auth_client, admin_client):
    root, child, grandchild = await _tree(auth_client, "Subpurge")
    await auth_client.delete(f"/api/pages/{root['slug']}")

    res = await admin_client.delete(f"/api/trash/{root['slug']}")
    assert res.status_code == 204

    rows = await db.execute_fetchall(
        "SELECT slug FROM pages WHERE slug IN (?, ?, ?)",
        (root["slug"], child["slug"], grandchild["slug"]),
    )
    assert rows == []


@pytest.mark.asyncio
async def test_a_page_trashed_before_its_parent_stays_a_separate_item(auth_client):
    root, child, grandchild = await _tree(auth_client, "Subearly")
    await auth_client.delete(f"/api/pages/{grandchild['slug']}")
    await auth_client.delete(f"/api/pages/{root['slug']}")

    items = await _trash_items(auth_client)
    assert items[root["slug"]]["descendant_count"] == 1
    assert items[grandchild["slug"]]["descendant_count"] == 0

    await auth_client.post(f"/api/trash/{root['slug']}/restore")
    assert (await auth_client.get(f"/api/pages/{child['slug']}")).status_code == 200
    assert (await auth_client.get(f"/api/pages/{grandchild['slug']}")).status_code == 404


@pytest.mark.asyncio
async def test_deleting_a_tree_with_someone_elses_page_is_refused(auth_client, admin_client):
    root = await _create(auth_client, "Subforeign Root")
    others = await _create(admin_client, "Subforeign Admin Child", root)

    res = await auth_client.delete(f"/api/pages/{root['slug']}")
    assert res.status_code == 403

    assert (await auth_client.get(f"/api/pages/{root['slug']}")).status_code == 200
    assert (await auth_client.get(f"/api/pages/{others['slug']}")).status_code == 200


@pytest.mark.asyncio
async def test_admin_can_delete_a_tree_with_pages_by_others(auth_client, admin_client):
    root = await _create(auth_client, "Subadmin Root")
    child = await _create(auth_client, "Subadmin Child", root)

    res = await admin_client.delete(f"/api/pages/{root['slug']}")
    assert res.status_code == 200
    assert (await admin_client.get(f"/api/pages/{child['slug']}")).status_code == 404


@pytest.mark.asyncio
async def test_moving_a_page_carries_its_subtree(auth_client):
    root, child, grandchild = await _tree(auth_client, "Submove")
    target = await _create(auth_client, "Submove Target")

    res = await auth_client.patch(
        f"/api/pages/{root['slug']}/move", json={"parent_id": target["id"]}
    )
    assert res.status_code == 200

    tree = (await auth_client.get("/api/pages/tree")).json()
    target_node = next(n for n in tree if n["slug"] == target["slug"])
    moved_root = target_node["children"][0]
    assert moved_root["slug"] == root["slug"]
    assert moved_root["children"][0]["slug"] == child["slug"]
    assert moved_root["children"][0]["children"][0]["slug"] == grandchild["slug"]
