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
        # <3 char words → LIKE fallback. Letters outside hex: other tests
        # store random hex media names, and a page holding both terms would
        # win the all-terms pass.
        "content_md": "qj content",
    })
    alpha_slug = alpha.json()["slug"]
    beta = await auth_client.post("/api/pages", json={
        "title": "beta only",
        "content_md": "wz content",
    })
    beta_slug = beta.json()["slug"]

    resp = await auth_client.get("/api/search", params={"q": "qj wz"})
    assert resp.status_code == 200
    data = resp.json()
    slugs = {r["slug"] for r in data["results"]}
    # OR semantics: both pages should appear even though neither contains both terms.
    assert alpha_slug in slugs
    assert beta_slug in slugs


async def _create(client, title, content):
    res = await client.post("/api/pages", json={"title": title, "content_md": content})
    return res.json()["slug"]


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
@pytest.mark.parametrize("q, both, first, second", [
    # 2-char term (LIKE) + 3-char term (FTS), keywords mid-sentence
    ("部署 伺服器", "上週部署到新伺服器時出了狀況。", "這次把部署流程整理好了。", "伺服器已經換新。"),
    ("デプロイ サーバー", "先週サーバーへのデプロイで問題がありました。",
     "デプロイ手順をまとめました。", "サーバーを交換しました。"),
    # Korean particles attach to the keywords
    ("배포 서버", "지난주 서버에 배포를 했습니다.", "배포를 정리했습니다.", "서버를 교체했습니다."),
    ("deployment server", "The deployment to the new server failed.",
     "We documented the deployment.", "The server was replaced."),
])
async def test_search_multi_term_requires_every_term(auth_client, q, both, first, second):
    """Whitespace-separated keywords mean all of them: a page with only one
    of the terms must not be returned while some page has every term."""
    both_slug = await _create(auth_client, "both", both)
    first_slug = await _create(auth_client, "first", first)
    second_slug = await _create(auth_client, "second", second)

    res = await auth_client.get("/api/search", params={"q": q})
    assert res.status_code == 200
    slugs = [r["slug"] for r in res.json()["results"]]
    assert both_slug in slugs
    assert first_slug not in slugs
    assert second_slug not in slugs
    assert res.json()["total"] == len(slugs)


@pytest.mark.asyncio
@pytest.mark.skipif(not _has_trigram, reason="SQLite < 3.43 — trigram not available")
async def test_search_cjk_keyword_inside_a_sentence(auth_client):
    """A keyword glued into an unspaced sentence is still found, title or body."""
    in_body = await _create(auth_client, "週會紀錄", "上週單一登入出了一點狀況，已經處理完畢。")
    in_title = await _create(auth_client, "關於單一登入的整理", "內容請見附件。")
    unrelated = await _create(auth_client, "團隊公告", "辦公室冷氣維修完成。")

    res = await auth_client.get("/api/search", params={"q": "單一登入"})
    slugs = {r["slug"] for r in res.json()["results"]}
    assert {in_body, in_title} <= slugs
    assert unrelated not in slugs


@pytest.mark.asyncio
async def test_search_multi_term_with_tag(auth_client):
    tagged = await _create(auth_client, "tagged", "zq alpha and zq beta together")
    untagged = await _create(auth_client, "untagged", "zq alpha and zq beta together")
    await _create(auth_client, "one term", "zq alpha alone")
    await auth_client.post(f"/api/pages/{tagged}/tags", json={"name": "multiterm"})

    res = await auth_client.get("/api/search", params={"q": "zq alpha", "tag": "multiterm"})
    slugs = [r["slug"] for r in res.json()["results"]]
    assert slugs == [tagged]
    assert untagged not in slugs
    assert res.json()["total"] == 1


@pytest.mark.asyncio
async def test_search_multi_term_paginates_consistently(auth_client):
    made = [await _create(auth_client, f"pg {i}", "kw1 kwpaging") for i in range(3)]
    await _create(auth_client, "only one", "kwpaging")

    seen = []
    for page in (1, 2, 3):
        res = await auth_client.get(
            "/api/search", params={"q": "kw1 kwpaging", "page": page, "per_page": 1}
        )
        data = res.json()
        assert data["total"] == 3
        seen += [r["slug"] for r in data["results"]]
    assert sorted(seen) == sorted(made)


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
async def test_search_snippet_leaves_out_sticky_note_markers(auth_client):
    await auth_client.post("/api/pages", json={
        "title": "Sticky Source",
        "content_md": (
            "Before\n\n:::sticky\nRight-hand note\n:::\n\n"
            ":::sticky left\nLeft-hand note\n:::\n\nAfter\n"
        ),
    })
    response = await auth_client.get("/api/search", params={"q": "note"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Sticky Source")
    assert snippet == "Before Right-hand <mark>note</mark> Left-hand <mark>note</mark> After"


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
async def test_search_snippet_prefers_prose_over_diagram_source(auth_client):
    await auth_client.post("/api/pages", json={
        "title": "Edit flow",
        "content_md": (
            "```mermaid\nsequenceDiagram\n  User->>Wiki: edit page\n  Wiki->>DB: save\n```\n\n"
            "You can edit any page from the toolbar.\n"
        ),
    })
    response = await auth_client.get("/api/search", params={"q": "edit"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Edit flow")
    assert snippet == "You can <mark>edit</mark> any page from the toolbar."


@pytest.mark.asyncio
async def test_search_snippet_shows_code_when_only_code_matches(auth_client):
    await auth_client.post("/api/pages", json={
        "title": "Diagram only",
        "content_md": "Intro text.\n\n```mermaid\nsequenceDiagram\n  User->>Wiki: hello\n```\n",
    })
    response = await auth_client.get("/api/search", params={"q": "sequenceDiagram"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Diagram only")
    assert "<mark>sequenceDiagram</mark>" in snippet


@pytest.mark.asyncio
async def test_search_snippet_does_not_start_or_end_inside_a_word(auth_client):
    words = [f"word{i:02d}" for i in range(80)]
    words[25] = "needle"
    content = " ".join(words)
    await auth_client.post("/api/pages", json={"title": "Long words", "content_md": content})
    response = await auth_client.get("/api/search", params={"q": "needle"})
    snippet = next(r["snippet"] for r in response.json()["results"] if r["title"] == "Long words")
    assert snippet.startswith("...") and snippet.endswith("...")
    inner = snippet[3:-3].replace("<mark>needle</mark>", "needle").split()
    assert all(w in words for w in inner)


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
