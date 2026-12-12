import pytest
from app.config import settings
from app.services.markdown_text import wikilink_targets
from app.services.page_slug import rewrite_page_slugs
from app.services.wikilink import extract_page_link_slugs, extract_wikilink_slugs

def test_extract_wikilink_slugs():
    content = "Check out [[page-1]] and [[page-2|Page Two]]. Also ![[trans-1]] and ![[trans-2|Heading]]."
    slugs = extract_wikilink_slugs(content)
    assert slugs == {"page-1", "page-2", "trans-1", "trans-2"}

def test_escaped_label_pipe_names_the_same_page_outside_tables():
    assert wikilink_targets("see [[page-1\\|Page One]]") == ["page-1"]


TABLE = "| Setting | Meaning |\n| --- | --- |\n"


def test_rewriting_slugs_keeps_table_rows_whole():
    content = TABLE + "| a | [[profile\\|Your Profile]] |\n| b | [[profile]] |\n\nSee [[profile]].\n"
    assert rewrite_page_slugs(content, {"profile": "AbCd1234"}) == (
        TABLE + "| a | [[AbCd1234\\|Your Profile]] |\n| b | [[AbCd1234\\|profile]] |\n\nSee [[AbCd1234|profile]].\n"
    )


@pytest.mark.asyncio
async def test_backlinks_update(auth_client, db):
    # 1. Create target pages
    res1 = await auth_client.post("/api/pages", json={"title": "Target 1"})
    t1_id = res1.json()["id"]
    t1_slug = res1.json()["slug"]
    res2 = await auth_client.post("/api/pages", json={"title": "Target 2"})
    t2_id = res2.json()["id"]
    t2_slug = res2.json()["slug"]

    # 2. Create source page with links
    res_src = await auth_client.post("/api/pages", json={
        "title": "Source",
        "content_md": f"Links to [[{t1_slug}]] and [[{t2_slug}]]."
    })
    src_id = res_src.json()["id"]
    src_slug = res_src.json()["slug"]

    # 3. Verify backlinks in DB
    rows = await db.execute_fetchall(
        "SELECT target_page_id FROM backlinks WHERE source_page_id = ?", (src_id,)
    )
    targets = [r["target_page_id"] for r in rows]
    assert t1_id in targets
    assert t2_id in targets

    # 4. Update source page (remove one link)
    await auth_client.put(f"/api/pages/{src_slug}", json={
        "content_md": f"Link to [[{t1_slug}]] only.",
        "base_version": 1,
    })

    # 5. Verify backlinks updated
    rows = await db.execute_fetchall(
        "SELECT target_page_id FROM backlinks WHERE source_page_id = ?", (src_id,)
    )
    targets = [r["target_page_id"] for r in rows]
    assert t1_id in targets
    assert t2_id not in targets

@pytest.mark.asyncio
async def test_get_backlinks_endpoint(auth_client):
    target = await auth_client.post("/api/pages", json={"title": "Target"})
    target_slug = target.json()["slug"]
    source = await auth_client.post("/api/pages", json={"title": "Source", "content_md": f"[[{target_slug}]]"})
    source_slug = source.json()["slug"]

    response = await auth_client.get(f"/api/pages/{target_slug}/backlinks")
    assert response.status_code == 200
    assert any(b["slug"] == source_slug for b in response.json())


def test_markdown_links_to_wiki_pages_are_extracted(monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com/")
    content = (
        "See [plain](/page/aaa), [heading](/page/bbb#setup), [edit](/page/ccc/edit), "
        "[absolute](https://wiki.example.com/page/ddd?x=1) and <https://wiki.example.com/page/eee>."
    )
    assert extract_page_link_slugs(content) == {"aaa", "bbb", "ccc", "ddd", "eee"}


def test_links_that_do_not_open_a_wiki_page_are_ignored(monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://wiki.example.com")
    content = (
        "[other site](https://other.example.com/page/aaa) "
        "[lookalike](https://wiki.example.com.evil.test/page/bbb) "
        "![image](/page/ccc) `[code](/page/ddd)` [search](/search?q=x)\n\n"
        "```\n[fenced](/page/eee)\n```\n"
    )
    assert extract_page_link_slugs(content) == set()


@pytest.mark.asyncio
async def test_markdown_link_shows_in_target_backlinks(auth_client):
    target = await auth_client.post("/api/pages", json={"title": "Target"})
    target_slug = target.json()["slug"]
    source = await auth_client.post(
        "/api/pages", json={"title": "Source", "content_md": f"[the target](/page/{target_slug})"}
    )

    response = await auth_client.get(f"/api/pages/{target_slug}/backlinks")

    assert [b["slug"] for b in response.json()] == [source.json()["slug"]]
