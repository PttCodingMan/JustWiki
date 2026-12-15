"""把公開頁面發布成靜態網站：只輸出能公開的內容，每頁有自己的 HTML 入口。"""
import json
from pathlib import Path

import pytest

from app.database import boot_db_context
from app.services import static_publish

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)
SITE_URL = "https://notes.example.com/"
SHELL = """<!doctype html>
<html lang="en">
  <head>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <script src="/theme-init.js"></script>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto" />
    <title>JustWiki</title>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
"""


@pytest.fixture
def dist(tmp_path) -> Path:
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text(SHELL, encoding="utf-8")
    (root / "assets" / "index-abc.js").write_text("console.log(1)", encoding="utf-8")
    (root / "assets" / "index-abc.js.gz").write_bytes(b"gz")
    (root / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    return root


async def _page(client, title, content="", parent=None, public=True):
    body = {"title": title, "content_md": content, "parent_id": parent["id"] if parent else None}
    r = await client.post("/api/pages", json=body)
    assert r.status_code == 201, r.text
    page = r.json()
    if public:
        r = await client.put(f"/api/pages/{page['slug']}", json={"is_public": True})
        assert r.status_code == 200, r.text
    return page


async def _upload(client, name, data):
    r = await client.post("/api/media/upload", files={"file": (name, data, "image/png")})
    assert r.status_code in (200, 201), r.text
    return r.json()["filename"]


@pytest.fixture
async def site(admin_client, admin_user):
    """home（公開，首頁）── guide（公開，標籤 howto）
       secret（不公開）
       team（公開但自己設了權限）── member（公開）"""
    shared = await _upload(admin_client, "shared.png", PNG)
    hidden = await _upload(admin_client, "hidden.png", PNG + b"hidden")
    secret = await _page(admin_client, "Secret plan", f"TOPSECRET body\n\n![h](/api/media/{hidden})\n", public=False)
    home = await _page(admin_client, "Ink Home", "")
    guide = await _page(admin_client, "Field Guide", "How to fold paper cranes, step by step.\n", home)
    r = await admin_client.post(f"/api/pages/{guide['slug']}/tags", json={"name": "howto"})
    assert r.status_code in (200, 201), r.text
    page = (await admin_client.get(f"/api/pages/{home['slug']}")).json()
    content = (
        f"Welcome to the notes.\n\n![cover](/api/media/{shared})\n\n"
        f"Read [[{guide['slug']}|the guide]] but not [[{secret['slug']}|the plan]] "
        f"or [plan link](/page/{secret['slug']}).\n"
    )
    r = await admin_client.put(f"/api/pages/{home['slug']}", json={
        "content_md": "OLD-DRAFT-TEXT\n", "base_version": page["version"],
    })
    assert r.status_code == 200, r.text
    r = await admin_client.put(f"/api/pages/{home['slug']}", json={
        "content_md": content, "base_version": page["version"] + 1,
    })
    assert r.status_code == 200, r.text
    r = await admin_client.post(f"/api/pages/{home['slug']}/comments", json={"content": "COMMENT-TEXT here"})
    assert r.status_code == 201, r.text
    team = await _page(admin_client, "Team room", "TEAM-ONLY\n")
    r = await admin_client.put(f"/api/pages/{team['slug']}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]})
    assert r.status_code == 200, r.text
    member = await _page(admin_client, "Team member", "MEMBER-ONLY\n", team)
    r = await admin_client.put("/api/settings", json={"site_name": "Ink Notes", "home_page_slug": home["slug"]})
    assert r.status_code == 200, r.text
    yield {
        "home": home, "guide": guide, "secret": secret, "team": team, "member": member,
        "shared": shared, "hidden": hidden,
    }
    # 其他測試共用同一個資料庫，這裡改過的全站設定與公開狀態都要還原
    async with boot_db_context() as conn:
        await conn.execute("DELETE FROM site_settings WHERE key IN ('site_name', 'home_page_slug')")
        await conn.execute(
            "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE slug IN (?, ?, ?, ?, ?)",
            tuple(site_page["slug"] for site_page in (home, guide, secret, team, member)),
        )
        await conn.commit()


async def _build(out: Path, dist: Path, site_url: str = SITE_URL) -> Path:
    await static_publish.build_site(out, site_url, dist)
    return out


def _snapshot(out: Path, path: str):
    return json.loads((out / "static-api" / f"{path}.json").read_text(encoding="utf-8"))["data"]


def _all_text(out: Path) -> str:
    return "\n".join(
        p.read_text(encoding="utf-8", errors="replace") for p in out.rglob("*") if p.is_file()
    )


def _tree_slugs(nodes) -> set[str]:
    return {n["slug"] for n in nodes} | {s for n in nodes for s in _tree_slugs(n.get("children") or [])}


async def test_only_public_pages_outside_restricted_spaces_are_published(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    published = _tree_slugs(_snapshot(out, "pages/tree"))
    assert {site["home"]["slug"], site["guide"]["slug"]} <= published
    assert not {site[k]["slug"] for k in ("secret", "team", "member")} & published
    text = _all_text(out)
    for marker in ("TOPSECRET", "Secret plan", "TEAM-ONLY", "MEMBER-ONLY"):
        assert marker not in text


async def test_only_media_the_published_pages_use_is_copied(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    assert (out / "api" / "media" / site["shared"]).read_bytes() == PNG
    assert not (out / "api" / "media" / site["hidden"]).exists()


async def test_comments_history_and_drafts_stay_out(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    text = _all_text(out)
    assert "COMMENT-TEXT" not in text
    assert "OLD-DRAFT-TEXT" not in text


async def test_links_to_unpublished_pages_become_text(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    home = _snapshot(out, f"pages/{site['home']['slug']}")
    assert f"[[{site['guide']['slug']}|the guide]]" in home["content_md"]
    assert "but not the plan or plan link." in home["content_md"]
    assert site["secret"]["slug"] not in _all_text(out)


async def test_the_home_page_is_the_pinned_one(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    settings = _snapshot(out, "settings")
    assert settings["home_page_slug"] == site["home"]["slug"]
    assert settings["site_name"] == "Ink Notes"


async def test_a_private_home_page_falls_back_to_the_first_published_root(site, admin_client, dist, tmp_path):
    r = await admin_client.put("/api/settings", json={"home_page_slug": site["secret"]["slug"]})
    assert r.status_code == 200, r.text

    out = await _build(tmp_path / "out", dist)

    settings = _snapshot(out, "settings")
    assert settings["home_page_slug"] == _snapshot(out, "pages/tree")[0]["slug"]


async def test_each_page_has_its_own_entry_with_search_and_social_metadata(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    guide = (out / "page" / f"{site['guide']['slug']}.html").read_text(encoding="utf-8")
    assert "<title>Field Guide - Ink Notes</title>" in guide
    assert '<meta name="description" content="How to fold paper cranes, step by step." />' in guide
    url = f"{SITE_URL}page/{site['guide']['slug']}"
    assert f'<link rel="canonical" href="{url}" />' in guide
    assert f'<meta property="og:url" content="{url}" />' in guide
    assert '<meta property="og:type" content="article" />' in guide
    assert '<meta name="justwiki-static" content="/" />' in guide

    home = (out / "index.html").read_text(encoding="utf-8")
    assert "<title>Ink Notes</title>" in home
    assert f'<link rel="canonical" href="{SITE_URL}" />' in home
    assert f'<meta property="og:image" content="{SITE_URL}api/media/{site["shared"]}" />' in home
    assert 'name="robots"' not in home
    assert '<meta name="robots" content="noindex" />' in (out / "404.html").read_text(encoding="utf-8")

    sitemap = (out / "sitemap.xml").read_text(encoding="utf-8")
    assert f"<loc>{SITE_URL}</loc>" in sitemap
    assert f"<loc>{url}</loc>" in sitemap
    assert f"Sitemap: {SITE_URL}sitemap.xml" in (out / "robots.txt").read_text(encoding="utf-8")


async def test_the_frontend_build_is_copied_without_precompressed_files(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    assert (out / "assets" / "index-abc.js").read_text(encoding="utf-8") == "console.log(1)"
    assert not (out / "assets" / "index-abc.js.gz").exists()
    # GitHub Pages 預設會用 Jekyll 處理，這個檔讓它原樣發布
    assert (out / ".nojekyll").is_file()


async def test_a_site_under_a_sub_path_points_its_assets_and_app_at_that_path(site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist, "https://someone.github.io/notes")

    guide = (out / "page" / f"{site['guide']['slug']}.html").read_text(encoding="utf-8")
    assert '<meta name="justwiki-static" content="/notes/" />' in guide
    assert 'src="/notes/assets/index-abc.js"' in guide
    assert 'href="/notes/favicon.svg"' in guide
    assert 'src="/notes/theme-init.js"' in guide
    assert 'href="https://fonts.googleapis.com/css2?family=Noto"' in guide
    url = f"https://someone.github.io/notes/page/{site['guide']['slug']}"
    assert f'<link rel="canonical" href="{url}" />' in guide


async def test_building_twice_gives_the_same_files(site, dist, tmp_path):
    first = await _build(tmp_path / "first", dist)
    second = await _build(tmp_path / "second", dist)

    def files(root):
        return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file()}

    assert files(first) == files(second)


async def test_a_site_url_must_be_an_absolute_web_address(dist, tmp_path):
    with pytest.raises(static_publish.PublishError):
        await static_publish.build_site(tmp_path / "out", "notes.example.com", dist)


async def test_a_missing_frontend_build_is_reported(site, tmp_path):
    with pytest.raises(static_publish.PublishError, match="frontend"):
        await static_publish.build_site(tmp_path / "out", SITE_URL, tmp_path / "nowhere")


# ── 部落格與別名網址 ──


@pytest.fixture
async def blog_site(admin_client, site):
    """notes（公開的部落格）── 21 篇公開文章、1 篇不公開的文章"""
    notes = await _page(admin_client, "Field Notes", "Notes from the workshop.\n")
    r = await admin_client.put(f"/api/pages/{notes['slug']}", json={"is_blog": True})
    assert r.status_code == 200, r.text
    posts = []
    for day in range(1, 22):
        post = await _page(admin_client, f"Post {day:02d}", f"Entry number {day}.\n", notes)
        r = await admin_client.put(f"/api/pages/{post['slug']}", json={"published_at": f"2025-03-{day:02d}T08:00:00"})
        assert r.status_code == 200, r.text
        posts.append(post)
    r = await admin_client.post(f"/api/pages/{posts[-1]['slug']}/tags", json={"name": "workshop"})
    assert r.status_code in (200, 201), r.text
    draft = await _page(admin_client, "Draft post", "DRAFT-TEXT\n", notes, public=False)
    yield {"notes": notes, "posts": posts, "draft": draft}
    async with boot_db_context() as conn:
        await conn.execute(
            "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? OR parent_id = ?",
            (notes["id"], notes["id"]),
        )
        await conn.execute("DELETE FROM page_redirects")
        await conn.commit()


async def test_a_blog_carries_every_published_post_for_the_reader_to_page_through(blog_site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    body = _snapshot(out, f"pages/{blog_site['notes']['slug']}/posts")
    assert body["total"] == 21
    assert [p["title"] for p in body["posts"][:2]] == ["Post 21", "Post 20"]
    assert body["tags"] == [{"name": "workshop", "count": 1}]
    assert body["years"] == [{"year": 2025, "count": 21}]
    assert "DRAFT-TEXT" not in _all_text(out)


async def test_a_blog_has_a_feed_with_the_site_addresses(blog_site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    slug = blog_site["notes"]["slug"]
    feed = (out / "api" / "pages" / slug / "feed.xml").read_text(encoding="utf-8")
    assert f"<link href=\"{SITE_URL}page/{blog_site['posts'][-1]['slug']}\"/>" in feed
    assert "Draft post" not in feed
    page = (out / "page" / f"{slug}.html").read_text(encoding="utf-8")
    assert f'<link rel="alternate" type="application/atom+xml" title="Field Notes" href="{SITE_URL}api/pages/{slug}/feed.xml" />' in page


async def test_a_post_entry_says_when_it_was_published_and_what_it_is_about(blog_site, dist, tmp_path):
    out = await _build(tmp_path / "out", dist)

    post = (out / "page" / f"{blog_site['posts'][-1]['slug']}.html").read_text(encoding="utf-8")
    assert '<meta property="article:published_time" content="2025-03-21T08:00:00Z" />' in post
    assert '<meta property="article:tag" content="workshop" />' in post
    sitemap = (out / "sitemap.xml").read_text(encoding="utf-8")
    assert f"<loc>{SITE_URL}page/{blog_site['notes']['slug']}?page=2</loc>" in sitemap
    assert f"page/{blog_site['notes']['slug']}?page=3" not in sitemap


async def test_an_alias_of_a_published_page_becomes_a_redirect_page(blog_site, site, admin_client, dist, tmp_path):
    post = blog_site["posts"][0]
    for path in ("/how-to-fold", "/2020/01/old-post.html"):
        r = await admin_client.post(f"/api/pages/{post['slug']}/aliases", json={"path": path})
        assert r.status_code == 201, r.text
    r = await admin_client.post(f"/api/pages/{site['secret']['slug']}/aliases", json={"path": "/secret-plan"})
    assert r.status_code == 201, r.text

    out = await _build(tmp_path / "out", dist)

    url = f"{SITE_URL}page/{post['slug']}"
    for stub in ("how-to-fold.html", "how-to-fold/index.html", "2020/01/old-post.html"):
        html = (out / stub).read_text(encoding="utf-8")
        assert f'<meta http-equiv="refresh" content="0; url={url}" />' in html
        assert f'<link rel="canonical" href="{url}" />' in html
    assert not (out / "secret-plan.html").exists()


async def test_a_path_inside_a_blog_carries_the_posts_under_it(blog_site, admin_client, dist, tmp_path):
    topics = await _page(admin_client, "Topics", "Grouped.\n", blog_site["notes"])
    nested = await _page(admin_client, "Nested entry", "Inside.\n", topics)

    out = await _build(tmp_path / "out", dist)

    assert [p["slug"] for p in _snapshot(out, f"pages/{topics['slug']}/posts")["posts"]] == [nested["slug"]]
    assert _snapshot(out, f"pages/{blog_site['notes']['slug']}/posts")["total"] == 22
    assert not (out / "api" / "pages" / topics["slug"] / "feed.xml").exists()
