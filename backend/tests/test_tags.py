import pytest

@pytest.mark.asyncio
async def test_tags(auth_client):
    # Create page
    created = await auth_client.post("/api/pages", json={
        "title": "Tag Page",
        "content_md": "Content"
    })
    slug = created.json()["slug"]

    # Add tag
    response = await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "test-tag"})
    assert response.status_code == 200
    assert response.json()["name"] == "test-tag"

    # Get page tags
    response = await auth_client.get(f"/api/pages/{slug}/tags")
    assert response.status_code == 200
    assert any(t["name"] == "test-tag" for t in response.json())

    # List all tags
    response = await auth_client.get("/api/tags")
    assert response.status_code == 200
    assert any(t["name"] == "test-tag" for t in response.json())

    # Remove tag
    response = await auth_client.delete(f"/api/pages/{slug}/tags/test-tag")
    assert response.status_code == 200
    assert response.json() == {"ok": True}

    # Verify removed
    response = await auth_client.get(f"/api/pages/{slug}/tags")
    assert "test-tag" not in response.json()


@pytest.mark.asyncio
async def test_tag_responses_carry_no_tag_id(auth_client):
    slug = (await auth_client.post("/api/pages", json={"title": "No ids", "content_md": "x"})).json()["slug"]

    added = await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "noid"})
    page_tags = await auth_client.get(f"/api/pages/{slug}/tags")
    all_tags = await auth_client.get("/api/tags")

    assert added.json() == {"name": "noid"}
    assert page_tags.json() == [{"name": "noid"}]
    assert all(set(t) == {"name", "page_count"} for t in all_tags.json())


@pytest.mark.asyncio
async def test_removing_a_tag_only_on_a_hidden_page_looks_like_removing_a_missing_tag(auth_client, db):
    from app.services.acl import invalidate_readable_cache

    hidden = (await auth_client.post("/api/pages", json={"title": "Hidden", "content_md": "x"})).json()
    mine = (await auth_client.post("/api/pages", json={"title": "Mine", "content_md": "x"})).json()
    await auth_client.post(f"/api/pages/{hidden['slug']}/tags", json={"name": "secret-tag"})
    cursor = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES ('tag_owner', 'x', 'editor')"
    )
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'write')",
        (hidden["id"], cursor.lastrowid),
    )
    await db.commit()
    invalidate_readable_cache()

    existing_elsewhere = await auth_client.delete(f"/api/pages/{mine['slug']}/tags/secret-tag")
    nowhere = await auth_client.delete(f"/api/pages/{mine['slug']}/tags/no-such-tag")

    assert existing_elsewhere.status_code == nowhere.status_code == 404
    assert existing_elsewhere.json() == nowhere.json()
    rows = await db.execute_fetchall("SELECT 1 FROM page_tags WHERE page_id = ?", (hidden["id"],))
    assert len(rows) == 1
