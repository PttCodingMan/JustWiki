"""部落格：標成部落格的頁面底下，整棵樹的葉子都是文章，中間的頁面只是路徑，文章依發布日期排序。"""
import xml.etree.ElementTree as ET

import pytest

from app.database import boot_db_context
from app.services import blog as blog_service
from app.services.acl import invalidate_readable_cache

ATOM = "{http://www.w3.org/2005/Atom}"


async def _page(client, title, content="", parent=None, **extra):
    body = {"title": title, "content_md": content, "parent_id": parent["id"] if parent else None, **extra}
    r = await client.post("/api/pages", json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def _set_created(slug, when):
    async with boot_db_context() as conn:
        await conn.execute("UPDATE pages SET created_at = ? WHERE slug = ?", (when, slug))
        await conn.commit()


@pytest.fixture
async def blog(admin_client):
    """notes（部落格）─┬─ old
                       ├─ topics（路徑）── deep
                       ├─ mid（標籤 rust）
                       └─ new"""
    notes = await _page(admin_client, "Field Notes", "Notes from the workshop.\n")
    r = await admin_client.put(f"/api/pages/{notes['slug']}", json={"is_blog": True})
    assert r.status_code == 200, r.text
    old = await _page(admin_client, "Old post", "The first post.\n", notes)
    await _set_created(old["slug"], "2024-03-01 09:00:00")
    topics = await _page(admin_client, "Topics", "Grouped posts.\n", notes)
    deep = await _page(admin_client, "Deep post", "Inside a path.\n", topics)
    await _set_created(deep["slug"], "2025-01-15 09:00:00")
    mid = await _page(admin_client, "Middle post", "## Heading\n\nSome **bold** words here.\n", notes)
    await _set_created(mid["slug"], "2025-06-01 09:00:00")
    new = await _page(admin_client, "New post", "Fresh.\n", notes)
    await _set_created(new["slug"], "2025-11-01 09:00:00")
    outside = await _page(admin_client, "Outside", "Not in a blog.\n")
    r = await admin_client.post(f"/api/pages/{mid['slug']}/tags", json={"name": "rust"})
    assert r.status_code == 200, r.text
    pages = {"notes": notes, "old": old, "topics": topics, "deep": deep, "mid": mid, "new": new, "outside": outside}
    yield pages
    async with boot_db_context() as conn:
        for page in pages.values():
            await conn.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? OR parent_id = ?",
                               (page["id"], page["id"]))
        await conn.commit()


async def _posts(client, slug, **params):
    r = await client.get(f"/api/pages/{slug}/posts", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _slugs(body):
    return [p["slug"] for p in body["posts"]]


# ── 標成部落格 ──


async def test_a_page_marked_as_a_blog_says_so(admin_client, blog):
    page = (await admin_client.get(f"/api/pages/{blog['notes']['slug']}")).json()

    assert page["is_blog"] is True
    tree = (await admin_client.get("/api/pages/tree")).json()
    node = next(n for n in tree if n["slug"] == blog["notes"]["slug"])
    assert node["is_blog"] is True


async def test_marking_a_blog_needs_manage_permission(admin_client, auth_client):
    page = await _page(admin_client, "Someone else's page")

    r = await auth_client.put(f"/api/pages/{page['slug']}", json={"is_blog": True})

    assert r.status_code == 403


async def test_a_page_can_be_created_as_a_blog(admin_client):
    page = await _page(admin_client, "Born a blog", is_blog=True)

    assert page["is_blog"] is True


# ── 文章列表 ──


async def test_posts_are_the_leaves_under_the_blog_newest_first(admin_client, blog):
    body = await _posts(admin_client, blog["notes"]["slug"])

    assert _slugs(body) == [blog[k]["slug"] for k in ("new", "mid", "deep", "old")]
    assert body["total"] == 4
    assert body["posts"][0]["published_at"].startswith("2025-11-01")


async def test_a_post_shows_its_tags_and_the_start_of_its_text(admin_client, blog):
    mid = (await _posts(admin_client, blog["notes"]["slug"]))["posts"][1]

    assert mid["tags"] == ["rust"]
    # 小標題不算進摘要，摘要只取段落
    assert mid["excerpt"] == "Some bold words here."


async def test_the_publish_date_can_be_set_and_moves_the_post(admin_client, blog):
    r = await admin_client.put(f"/api/pages/{blog['old']['slug']}", json={"published_at": "2026-01-02T08:00:00"})
    assert r.status_code == 200, r.text
    assert r.json()["published_at"].startswith("2026-01-02")

    body = await _posts(admin_client, blog["notes"]["slug"])

    assert body["posts"][0]["slug"] == blog["old"]["slug"]


@pytest.mark.parametrize("value", ["yesterday", "2026-13-40"])
async def test_a_publish_date_must_be_a_date(admin_client, blog, value):
    r = await admin_client.put(f"/api/pages/{blog['old']['slug']}", json={"published_at": value})

    assert r.status_code == 422


async def test_posts_come_in_pages(admin_client, blog):
    first = await _posts(admin_client, blog["notes"]["slug"], per_page=2)
    second = await _posts(admin_client, blog["notes"]["slug"], per_page=2, page=2)

    assert _slugs(first) == [blog["new"]["slug"], blog["mid"]["slug"]]
    assert _slugs(second) == [blog["deep"]["slug"], blog["old"]["slug"]]
    assert first["per_page"] == 2 and first["total"] == 4


async def test_posts_filter_by_tag_and_year_and_list_both(admin_client, blog):
    slug = blog["notes"]["slug"]

    assert _slugs(await _posts(admin_client, slug, tag="rust")) == [blog["mid"]["slug"]]
    assert _slugs(await _posts(admin_client, slug, year=2024)) == [blog["old"]["slug"]]
    body = await _posts(admin_client, slug)
    assert body["years"] == [{"year": 2025, "count": 3}, {"year": 2024, "count": 1}]
    assert body["tags"] == [{"name": "rust", "count": 1}]


async def test_a_reader_sees_only_the_posts_they_can_read(admin_client, auth_client, admin_user, blog):
    r = await admin_client.put(f"/api/pages/{blog['mid']['slug']}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]})
    assert r.status_code == 200, r.text

    body = await _posts(auth_client, blog["notes"]["slug"])

    assert _slugs(body) == [blog[k]["slug"] for k in ("new", "deep", "old")]
    assert body["tags"] == []
    new = (await auth_client.get(f"/api/pages/{blog['new']['slug']}")).json()
    assert new["blog"]["previous"]["slug"] == blog["deep"]["slug"]


async def test_a_path_inside_a_blog_lists_the_posts_under_it(admin_client, blog):
    body = await _posts(admin_client, blog["topics"]["slug"])

    assert _slugs(body) == [blog["deep"]["slug"]]


async def test_only_a_blog_and_its_paths_list_posts(admin_client, blog):
    for key in ("old", "outside"):
        r = await admin_client.get(f"/api/pages/{blog[key]['slug']}/posts")
        assert r.status_code == 404, key
    lists = {k: (await admin_client.get(f"/api/pages/{blog[k]['slug']}")).json()["post_list"] for k in blog}
    assert lists == {k: k in ("notes", "topics") for k in blog}


async def test_a_post_that_gets_a_subpage_becomes_a_path(admin_client, blog):
    appendix = await _page(admin_client, "Appendix", "Notes for the old post.\n", blog["old"])

    body = await _posts(admin_client, blog["notes"]["slug"])

    assert blog["old"]["slug"] not in _slugs(body)
    assert appendix["slug"] in _slugs(body)


# ── 文章頁 ──


async def test_a_post_knows_its_blog_date_and_neighbours(admin_client, blog):
    mid = (await admin_client.get(f"/api/pages/{blog['mid']['slug']}")).json()

    assert mid["blog"]["slug"] == blog["notes"]["slug"]
    assert mid["blog"]["title"] == "Field Notes"
    assert mid["blog"]["published_at"].startswith("2025-06-01")
    assert mid["blog"]["previous"] == {"slug": blog["deep"]["slug"], "title": "Deep post"}
    assert mid["blog"]["next"] == {"slug": blog["new"]["slug"], "title": "New post"}


async def test_a_post_inside_a_path_belongs_to_the_blog_above(admin_client, blog):
    deep = (await admin_client.get(f"/api/pages/{blog['deep']['slug']}")).json()

    assert deep["blog"]["slug"] == blog["notes"]["slug"]
    assert deep["blog"]["previous"]["slug"] == blog["old"]["slug"]
    assert deep["blog"]["next"]["slug"] == blog["mid"]["slug"]


async def test_the_blog_its_paths_and_other_pages_have_no_post_details(admin_client, blog):
    for key in ("notes", "topics", "outside"):
        page = (await admin_client.get(f"/api/pages/{blog[key]['slug']}")).json()
        assert page["blog"] is None, key


async def _nested(client, blog):
    """在 notes 底下再放一個部落格 inner，裡面一篇 leaf。"""
    inner = await _page(client, "Inner blog", "", blog["topics"], is_blog=True)
    leaf = await _page(client, "Inner post", "", inner)
    return inner, leaf


async def test_a_nested_blog_keeps_its_posts_to_itself(admin_client, blog):
    inner, leaf = await _nested(admin_client, blog)

    leaf_page = (await admin_client.get(f"/api/pages/{leaf['slug']}")).json()
    assert leaf_page["blog"]["slug"] == inner["slug"]
    assert (leaf_page["blog"]["previous"], leaf_page["blog"]["next"]) == (None, None)

    inner_page = (await admin_client.get(f"/api/pages/{inner['slug']}")).json()
    assert (inner_page["post_list"], inner_page["blog"]) == (True, None)

    mid = (await admin_client.get(f"/api/pages/{blog['mid']['slug']}")).json()
    assert mid["blog"]["previous"]["slug"] == blog["deep"]["slug"]


async def _steps(conn, user, page):
    """讀一頁的部落格資訊，SQLite 執行了幾步。用步數而不是時間，結果才不受機器快慢影響。"""
    count = 0

    def tick():
        nonlocal count
        count += 1

    await conn.set_progress_handler(tick, 10)
    try:
        details = await blog_service.page_details(conn, user, page)
    finally:
        await conn.set_progress_handler(None, 0)
    return count, details


@pytest.mark.parametrize("key", ["outside", "notes", "topics", "mid"])
async def test_viewing_a_page_costs_the_same_however_many_other_pages_there_are(auth_user, blog, key):
    user, page = auth_user["user"], blog[key]
    async with boot_db_context() as conn:
        await blog_service.page_details(conn, user, page)
        few, expected = await _steps(conn, user, page)
        await conn.executemany(
            "INSERT INTO pages (slug, title, content_md, created_by) VALUES (?, 'Filler', '', ?)",
            [(f"filler{i:04d}", user["id"]) for i in range(2000)],
        )
        await conn.commit()
        try:
            invalidate_readable_cache()
            # 先讀一次，可讀頁面的快取才是熱的，量到的只有部落格資訊本身（admin 沒有這個快取，所以用一般使用者）
            await blog_service.page_details(conn, user, page)
            many, details = await _steps(conn, user, page)
        finally:
            await conn.execute("DELETE FROM pages WHERE slug LIKE 'filler%'")
            await conn.commit()
            invalidate_readable_cache()
    assert details == expected
    assert many <= few + 20


# ── Feed ──


async def test_the_feed_lists_only_public_posts(admin_client, client, blog):
    for key in ("notes", "new", "deep"):
        r = await admin_client.put(f"/api/pages/{blog[key]['slug']}", json={"is_public": True})
        assert r.status_code == 200, r.text

    r = await client.get(f"/api/pages/{blog['notes']['slug']}/feed.xml")

    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/atom+xml")
    feed = ET.fromstring(r.text)
    assert feed.find(f"{ATOM}title").text == "Field Notes"
    entries = feed.findall(f"{ATOM}entry")
    assert [e.find(f"{ATOM}title").text for e in entries] == ["New post", "Deep post"]
    link = entries[0].find(f"{ATOM}link").get("href")
    assert link.endswith(f"/page/{blog['new']['slug']}")


async def test_a_blog_that_is_not_public_has_no_feed(client, blog):
    r = await client.get(f"/api/pages/{blog['notes']['slug']}/feed.xml")

    assert r.status_code == 404


def test_an_excerpt_joins_chinese_paragraphs_without_a_space():
    from app.services.blog import excerpt

    assert excerpt("第一段結尾。\n\n第二段開頭。\n") == "第一段結尾。第二段開頭。"
    assert excerpt("First part.\n\nSecond part.\n") == "First part. Second part."


async def test_posts_are_not_orphans_because_their_blog_lists_them(admin_client, blog):
    from app.database import get_db
    from app.services.page_lint import find_orphan_pages

    rows = await find_orphan_pages(await get_db(), {"id": 0, "role": "admin"}, blog["notes"]["id"])

    # 部落格列表就是連到文章的地方；路徑頁和一般頁面一樣，要有人連
    assert {r["slug"] for r in rows} == {blog["topics"]["slug"]}