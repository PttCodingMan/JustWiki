import sqlite3

import pytest

@pytest.mark.asyncio
async def test_search(auth_client):
    # Create page to search for
    created = await auth_client.post("/api/pages", json={
        "title": "Search Me",
        "content_md": "Find this hidden treasure",
    })
    slug = created.json()["slug"]

    # Search by title
    response = await auth_client.get("/api/search", params={"q": "Search"})
    assert response.status_code == 200
    data = response.json()
    assert any(r["title"] == "Search Me" for r in data["results"])

    # Search by content
    response = await auth_client.get("/api/search", params={"q": "treasure"})
    assert response.status_code == 200
    data = response.json()
    assert any(r["slug"] == slug for r in data["results"])

    # Search with tag
    await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "findme"})
    response = await auth_client.get("/api/search", params={"q": "Search", "tag": "findme"})
    assert response.status_code == 200
    data = response.json()
    assert any(r["slug"] == slug for r in data["results"])

@pytest.mark.asyncio
async def test_search_no_results(auth_client):
    response = await auth_client.get("/api/search", params={"q": "nonexistentstuff"})
    assert response.status_code == 200
    assert response.json()["results"] == []


# ---------- CJK search (trigram tokenizer) ----------

_has_trigram = tuple(int(x) for x in sqlite3.sqlite_version.split(".")) >= (3, 43, 0)


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_chinese_phrase(auth_client):
    """Multi-character Chinese phrase should be found as a substring."""
    created = await auth_client.post("/api/pages", json={
        "title": "機器學習入門",
        "content_md": "本文介紹機器學習的基本概念與應用場景。",
    })
    slug = created.json()["slug"]

    # Partial phrase — should match via trigram substring
    resp = await auth_client.get("/api/search", params={"q": "機器學習"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])

    # Shorter substring in content
    resp = await auth_client.get("/api/search", params={"q": "基本概念"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_japanese(auth_client):
    """Japanese text should be searchable via trigram."""
    created = await auth_client.post("/api/pages", json={
        "title": "プログラミング入門",
        "content_md": "この記事ではプログラミングの基礎を学びます。",
    })
    slug = created.json()["slug"]

    resp = await auth_client.get("/api/search", params={"q": "プログラミング"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_korean(auth_client):
    """Korean text should be searchable via trigram."""
    created = await auth_client.post("/api/pages", json={
        "title": "인공지능 개요",
        "content_md": "이 문서는 인공지능의 기본 개념을 다룹니다.",
    })
    slug = created.json()["slug"]

    resp = await auth_client.get("/api/search", params={"q": "인공지능"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_mixed_with_latin(auth_client):
    """Pages mixing CJK and Latin text should be found by either."""
    created = await auth_client.post("/api/pages", json={
        "title": "Python 深度學習",
        "content_md": "使用 TensorFlow 進行深度學習模型訓練。",
    })
    slug = created.json()["slug"]

    # Search by CJK portion
    resp = await auth_client.get("/api/search", params={"q": "深度學習"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])

    # Search by Latin portion
    resp = await auth_client.get("/api/search", params={"q": "TensorFlow"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
async def test_search_short_query_like_fallback(auth_client):
    """Queries shorter than 3 chars should fall back to LIKE and still find results."""
    created = await auth_client.post("/api/pages", json={
        "title": "專案總覽",
        "content_md": "這是專案的總覽頁面。",
    })
    slug = created.json()["slug"]

    # Single character
    resp = await auth_client.get("/api/search", params={"q": "專"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])

    # Two characters
    resp = await auth_client.get("/api/search", params={"q": "專案"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
async def test_search_like_escapes_wildcards(auth_client):
    """LIKE fallback must treat % and _ in user input literally, not as wildcards."""
    # The "hit" page has a literal "%" in its content; the "miss" page does not.
    hit = await auth_client.post("/api/pages", json={
        "title": "折扣",
        "content_md": "全館 80% off 限時優惠",
    })
    hit_slug = hit.json()["slug"]
    miss = await auth_client.post("/api/pages", json={
        "title": "其他",
        "content_md": "沒有折扣標示",
    })
    miss_slug = miss.json()["slug"]

    resp = await auth_client.get("/api/search", params={"q": "80%"})
    assert resp.status_code == 200
    data = resp.json()
    slugs = {r["slug"] for r in data["results"]}
    assert hit_slug in slugs
    # If "%" were treated as a wildcard, the miss page would also match — it must not.
    assert miss_slug not in slugs


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_natural_language_question(auth_client):
    """A CJK question whose keywords appear in the page (but the question
    itself is not a substring of the page) must still find that page.

    This is the regression for the bug where '志工相關的頁面在哪'
    found nothing despite a page containing '志工'.
    """
    created = await auth_client.post("/api/pages", json={
        "title": "志工名單",
        "content_md": "本頁列出本社所有志工的聯絡方式。",
    })
    slug = created.json()["slug"]

    # Long natural-language question — the question itself is NOT a
    # substring of the page, so naïve FTS phrase matching would miss.
    resp = await auth_client.get(
        "/api/search", params={"q": "志工相關的頁面在哪"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert any(r["slug"] == slug for r in data["results"])


@pytest.mark.asyncio
async def test_search_or_semantics_in_like_fallback(auth_client):
    """Multi-word short queries should match pages containing ANY term (OR), not all."""
    alpha = await auth_client.post("/api/pages", json={
        "title": "alpha only",
        "content_md": "ab content",  # <3 char words → LIKE fallback
    })
    alpha_slug = alpha.json()["slug"]
    beta = await auth_client.post("/api/pages", json={
        "title": "beta only",
        "content_md": "cd content",
    })
    beta_slug = beta.json()["slug"]

    resp = await auth_client.get("/api/search", params={"q": "ab cd"})
    assert resp.status_code == 200
    data = resp.json()
    slugs = {r["slug"] for r in data["results"]}
    # OR semantics: both pages should appear even though neither contains both terms.
    assert alpha_slug in slugs
    assert beta_slug in slugs


@pytest.mark.asyncio
async def test_search_snippet_shows_readable_text_not_markdown_syntax(auth_client):
    await auth_client.post("/api/pages", json={
        "title": "Snippet Source",
        "content_md": (
            "# Deploy guide\n\n"
            "> **Note:** read [[AbCd1234|the checklist]] and ![diagram](/api/media/x.png) first.\n\n"
            "- Run `make deploy` on the [staging host](https://example.com)\n"
            ":::warning\nNever skip ~~the~~ backups\n:::\n"
        ),
    })
    response = await auth_client.get("/api/search", params={"q": "checklist"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Snippet Source")
    assert snippet == (
        "Deploy guide Note: read the <mark>checklist</mark> and diagram first. "
        "Run make deploy on the staging host Never skip the backups"
    )


@pytest.mark.asyncio
async def test_search_snippet_separates_list_items(auth_client):
    await auth_client.post("/api/pages", json={
        "title": "Feature map",
        "content_md": "- Editing\n  - Markdown\n  - Slash commands\n- Search\n",
    })
    response = await auth_client.get("/api/search", params={"q": "Markdown"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Feature map")
    assert snippet == "Editing · <mark>Markdown</mark> · Slash commands · Search"


@pytest.mark.asyncio
async def test_search_by_tag_alone(auth_client):
    """Home's tag chips link to /search?q=&tag=… — a tag with no query lists
    every readable page carrying that tag."""
    tagged = (await auth_client.post("/api/pages", json={
        "title": "Tag Only A", "content_md": "alpha",
    })).json()["slug"]
    other = (await auth_client.post("/api/pages", json={
        "title": "Tag Only B", "content_md": "beta",
    })).json()["slug"]
    await auth_client.post(f"/api/pages/{tagged}/tags", json={"name": "tagonlychip"})

    for q in ("", "  "):
        res = await auth_client.get("/api/search", params={"q": q, "tag": "tagonlychip"})
        assert res.status_code == 200
        slugs = [r["slug"] for r in res.json()["results"]]
        assert slugs == [tagged]
        assert other not in slugs
        assert res.json()["total"] == 1

    # Soft-deleted pages drop out of the tag listing.
    await auth_client.delete(f"/api/pages/{tagged}")
    res = await auth_client.get("/api/search", params={"tag": "tagonlychip"})
    assert res.json()["results"] == []


@pytest.mark.asyncio
async def test_search_requires_query_or_tag(auth_client):
    for params in ({}, {"q": ""}, {"q": "   "}):
        res = await auth_client.get("/api/search", params=params)
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_search_finds_text_inside_an_article_mindmap_block(auth_client):
    created = await auth_client.post("/api/pages", json={
        "title": "Roadmap",
        "content_md": "Intro\n\n```mindmap radial\n# Launch\n## Zephyrine rollout\n```\n",
    })
    slug = created.json()["slug"]

    response = await auth_client.get("/api/search", params={"q": "Zephyrine"})
    assert response.status_code == 200
    result = next(r for r in response.json()["results"] if r["slug"] == slug)
    assert "<mark>Zephyrine</mark> rollout" in result["snippet"]
