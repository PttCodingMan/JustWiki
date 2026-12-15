"""部落格：標成部落格的頁面，直接子頁面就是文章，依發布日期排序。"""
import xml.etree.ElementTree as ET

import pytest

from app.database import boot_db_context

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
    """notes（部落格）── 三篇文章，其中 old 有孫頁面；one 有標籤 rust"""
    notes = await _page(admin_client, "Field Notes", "Notes from the workshop.\n")
    r = await admin_client.put(f"/api/pages/{notes['slug']}", json={"is_blog": True})
    assert r.status_code == 200, r.text
    old = await _page(admin_client, "Old post", "The first post.\n", notes)
    await _set_created(old["slug"], "2024-03-01 09:00:00")
    child = await _page(admin_client, "Appendix", "Not a post.\n", old)
    mid = await _page(admin_client, "Middle post", "## Heading\n\nSome **bold** words here.\n", notes)
    await _set_created(mid["slug"], "2025-06-01 09:00:00")
    new = await _page(admin_client, "New post", "Fresh.\n", notes)
    await _set_created(new["slug"], "2025-11-01 09:00:00")
    r = await admin_client.post(f"/api/pages/{mid['slug']}/tags", json={"name": "rust"})
    assert r.status_code == 200, r.text
    yield {"notes": notes, "old": old, "child": child, "mid": mid, "new": new}
    async with boot_db_context() as conn:
        await conn.execute(
            "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (?, ?, ?, ?, ?)",
            tuple(blog_page["id"] for blog_page in (notes, old, child, mid, new)),
        )
        await conn.commit()


async def _posts(client, slug, **params):
    r = await client.get(f"/api/pages/{slug}/posts", params=params)
    assert r.status_code == 200, r.text
    return r.json()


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


async def test_posts_are_the_direct_children_newest_first(admin_client, blog):
    body = await _posts(admin_client, blog["notes"]["slug"])

    assert [p["slug"] for p in body["posts"]] == [blog[k]["slug"] for k in ("new", "mid", "old")]
    assert body["total"] == 3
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

    assert [p["slug"] for p in first["posts"]] == [blog["new"]["slug"], blog["mid"]["slug"]]
    assert [p["slug"] for p in second["posts"]] == [blog["old"]["slug"]]
    assert first["per_page"] == 2 and first["total"] == 3


async def test_posts_filter_by_tag_and_year_and_list_both(admin_client, blog):
    slug = blog["notes"]["slug"]

    assert [p["slug"] for p in (await _posts(admin_client, slug, tag="rust"))["posts"]] == [blog["mid"]["slug"]]
    assert [p["slug"] for p in (await _posts(admin_client, slug, year=2024))["posts"]] == [blog["old"]["slug"]]
    body = await _posts(admin_client, slug)
    assert body["years"] == [{"year": 2025, "count": 2}, {"year": 2024, "count": 1}]
    assert body["tags"] == [{"name": "rust", "count": 1}]


async def test_a_reader_sees_only_the_posts_they_can_read(admin_client, auth_client, admin_user, blog):
    r = await admin_client.put(f"/api/pages/{blog['mid']['slug']}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]})
    assert r.status_code == 200, r.text

    body = await _posts(auth_client, blog["notes"]["slug"])

    assert [p["slug"] for p in body["posts"]] == [blog["new"]["slug"], blog["old"]["slug"]]
    assert body["tags"] == []
    new = (await auth_client.get(f"/api/pages/{blog['new']['slug']}")).json()
    assert new["blog"]["previous"]["slug"] == blog["old"]["slug"]


async def test_a_page_that_is_not_a_blog_has_no_posts(admin_client, blog):
    r = await admin_client.get(f"/api/pages/{blog['old']['slug']}/posts")

    assert r.status_code == 404


# ── 文章頁 ──


async def test_a_post_knows_its_blog_date_and_neighbours(admin_client, blog):
    mid = (await admin_client.get(f"/api/pages/{blog['mid']['slug']}")).json()

    assert mid["blog"]["slug"] == blog["notes"]["slug"]
    assert mid["blog"]["title"] == "Field Notes"
    assert mid["blog"]["published_at"].startswith("2025-06-01")
    assert mid["blog"]["previous"] == {"slug": blog["old"]["slug"], "title": "Old post"}
    assert mid["blog"]["next"] == {"slug": blog["new"]["slug"], "title": "New post"}


async def test_pages_outside_a_blog_have_no_post_details(admin_client, blog):
    for key in ("notes", "child"):
        page = (await admin_client.get(f"/api/pages/{blog[key]['slug']}")).json()
        assert page["blog"] is None


# ── Feed ──


async def test_the_feed_lists_only_public_posts(admin_client, client, blog):
    for key in ("notes", "new", "old"):
        r = await admin_client.put(f"/api/pages/{blog[key]['slug']}", json={"is_public": True})
        assert r.status_code == 200, r.text

    r = await client.get(f"/api/pages/{blog['notes']['slug']}/feed.xml")

    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/atom+xml")
    feed = ET.fromstring(r.text)
    assert feed.find(f"{ATOM}title").text == "Field Notes"
    entries = feed.findall(f"{ATOM}entry")
    assert [e.find(f"{ATOM}title").text for e in entries] == ["New post", "Old post"]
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

    # 部落格列表就是連到文章的地方；文章底下的子頁面還是要有人連
    assert {r["slug"] for r in rows} == {blog["child"]["slug"]}
