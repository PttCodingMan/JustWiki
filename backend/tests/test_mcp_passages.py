"""MCP tools that find and read parts of pages: find_passages, page sections,
outlines, and the path of a search hit."""
import json
from pathlib import Path

import pytest

from app.config import settings
from app.services.acl import invalidate_readable_cache

from tests.ask_corpus import CORPUS
# _mcp_running 是 autouse fixture，匯入後在這個檔案也會生效
from tests.test_mcp import (  # noqa: F401
    _api_token, _call_tool, _create_page, _error_text, _mcp_client, _mcp_running,
    _other_user_client, _restrict_to, _rpc,
)

ANCHOR_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "ask" / "heading_anchors.json").read_text(encoding="utf-8")
)

BURNS = "燒燙傷急救"


@pytest.fixture
async def corpus(auth_client, db):
    """The corpus as the only live pages of the wiki. {title: page}."""
    await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE deleted_at IS NULL")
    await db.commit()
    pages = {title: await _create_page(auth_client, title, content) for title, content in CORPUS.items()}
    invalidate_readable_cache()
    return pages


async def _user_id(db, username: str) -> int:
    return (await db.execute_fetchall("SELECT id FROM users WHERE username = ?", (username,)))[0]["id"]


async def _call(auth_client, name: str, arguments: dict, scope: str = "read") -> dict:
    token = await _api_token(auth_client, scope=scope)
    async with _mcp_client(token) as mc:
        return await _call_tool(mc, name, arguments)


async def _ok(auth_client, name: str, arguments: dict, scope: str = "read") -> dict:
    result = await _call(auth_client, name, arguments, scope)
    assert not result.get("isError"), result
    return result["structuredContent"]


# ── find_passages ──────────────────────────────────────────────────────────


async def test_find_passages_answers_a_question_without_a_model_configured(corpus, auth_client, monkeypatch):
    monkeypatch.setattr(settings, "ASK_BASE_URL", "")
    body = await _ok(auth_client, "find_passages", {"question": "避難包要幫嬰兒準備什麼"})
    hit = next(p for p in body["passages"] if p["anchor"] == "嬰幼兒用品")
    assert hit == {
        "slug": corpus["避難包清單"]["slug"],
        "title": "避難包清單",
        "headings": ["嬰幼兒用品"],
        "anchor": "嬰幼兒用品",
        "text": "奶粉、奶瓶、尿布至少準備 3 天份，另外放一條小毯子。",
    }


async def test_find_passages_lists_the_enclosing_headings_outermost_first(auth_client):
    await _create_page(auth_client, "Ops", "# Deploy\n\nx\n\n## Rollback\n\nrun wombatctl undo\n")
    body = await _ok(auth_client, "find_passages", {"question": "wombatctl"})
    assert [(p["headings"], p["anchor"]) for p in body["passages"]] == [(["Deploy", "Rollback"], "rollback")]


async def test_find_passages_has_no_anchor_for_text_before_the_first_heading(corpus, auth_client):
    body = await _ok(auth_client, "find_passages", {"question": "燒燙傷的處理口訣"})
    intro = next(p for p in body["passages"] if "口訣" in p["text"])
    assert (intro["headings"], intro["anchor"]) == ([], None)


async def test_a_found_passage_can_be_read_as_a_section(corpus, auth_client):
    body = await _ok(auth_client, "find_passages", {"question": "冰箱裡的食物停電可以放多久"})
    hit = next(p for p in body["passages"] if p["anchor"])
    section = await _ok(auth_client, "read_page", {"slug": hit["slug"], "section": hit["anchor"]})
    assert hit["text"] in section["content_md"]


async def test_find_passages_returns_an_empty_list_when_nothing_matches(corpus, auth_client):
    assert await _ok(auth_client, "find_passages", {"question": "股票怎麼買"}) == {"passages": []}


async def test_find_passages_takes_questions_of_1_to_500_characters(corpus, auth_client):
    await _ok(auth_client, "find_passages", {"question": "水" * 500})
    _error_text(await _call(auth_client, "find_passages", {"question": "水" * 501}))
    _error_text(await _call(auth_client, "find_passages", {"question": ""}))


async def test_find_passages_leaves_out_unreadable_and_trashed_pages(corpus, auth_client, db):
    question = {"question": "被熱水燙傷要沖水沖多久"}
    burns = corpus[BURNS]
    copy = await _create_page(auth_client, "燒燙傷舊版", CORPUS[BURNS])

    async def slugs():
        return {p["slug"] for p in (await _ok(auth_client, "find_passages", question))["passages"]}

    assert {burns["slug"], copy["slug"]} <= await slugs()

    assert (await auth_client.delete(f"/api/pages/{copy['slug']}")).status_code in (200, 204)
    assert copy["slug"] not in await slugs()

    async with await _other_user_client(db, "mcp_passage_owner") as owner:
        hidden = await _create_page(owner, "燒燙傷機密", CORPUS[BURNS])
    assert hidden["slug"] in await slugs()
    await _restrict_to(db, hidden["id"], await _user_id(db, "mcp_passage_owner"))
    found = await slugs()
    assert hidden["slug"] not in found
    assert burns["slug"] in found


# ── read_page(section) ─────────────────────────────────────────────────────

RUNBOOK = (
    "Intro.\r\n\r\n"
    "# Deploy\r\n\r\nPush the\u2028tag.\r\n\r\n"
    "## Rollback\r\n\r\nRun undo.  \r\n\r\n"
    "### Database\r\n\r\n```sh\r\n# restore\r\n```\r\n\r\n"
    "## Rollback\r\n\r\nSecond one.\r\n\r\n"
    "# After\r\n\r\nRun undo.  \r\n"
)


async def test_read_page_section_returns_only_that_section_with_its_subheadings(auth_client):
    page = await _create_page(auth_client, "Runbook", RUNBOOK)
    whole = await _ok(auth_client, "read_page", {"slug": page["slug"]})
    assert (whole["content_md"], whole["section"]) == (RUNBOOK, None)

    part = await _ok(auth_client, "read_page", {"slug": page["slug"], "section": "rollback"})
    assert part["content_md"] == (
        "## Rollback\r\n\r\nRun undo.  \r\n\r\n### Database\r\n\r\n```sh\r\n# restore\r\n```\r\n\r\n"
    )
    assert part["section"] == "rollback"
    assert {k: v for k, v in part.items() if k not in ("content_md", "section")} == {
        k: v for k, v in whole.items() if k not in ("content_md", "section")
    }

    second = await _ok(auth_client, "read_page", {"slug": page["slug"], "section": "rollback-1"})
    assert second["content_md"] == "## Rollback\r\n\r\nSecond one.\r\n\r\n"


@pytest.mark.parametrize("section", ["nope", "", "Rollback"])
async def test_read_page_with_an_unknown_section_lists_the_anchors(auth_client, section):
    page = await _create_page(auth_client, "Runbook", RUNBOOK)
    text = _error_text(await _call(auth_client, "read_page", {"slug": page["slug"], "section": section}))
    assert "deploy, rollback, database, rollback-1, after" in text


@pytest.mark.parametrize("content_md", ["plain text", "> ## quoted\n"])
async def test_read_page_section_of_a_page_without_headings_says_so(auth_client, content_md):
    page = await _create_page(auth_client, "Flat", content_md)
    text = _error_text(await _call(auth_client, "read_page", {"slug": page["slug"], "section": "quoted"}))
    assert "no headings" in text


async def test_editing_inside_a_section_leaves_the_rest_of_the_page_unchanged(auth_client):
    page = await _create_page(auth_client, "Runbook", RUNBOOK)
    part = await _ok(auth_client, "read_page", {"slug": page["slug"], "section": "rollback"})
    # "Run undo." 在整頁出現兩次，所以拿整節當 old_text 才只會命中一次
    await _ok(auth_client, "edit_page", {
        "slug": page["slug"], "base_version": part["version"],
        "old_text": part["content_md"],
        "new_text": part["content_md"].replace("Run undo.", "Run undo twice."),
    }, scope="write")

    before, after = RUNBOOK.split("Run undo.", 1)
    got = await _ok(auth_client, "read_page", {"slug": page["slug"]})
    assert got["content_md"].encode() == f"{before}Run undo twice.{after}".encode()


async def test_tool_descriptions_warn_against_writing_a_section_as_the_whole_page(auth_client):
    token = await _api_token(auth_client)
    async with _mcp_client(token) as mc:
        tools = (await _rpc(mc, "tools/list")).json()["result"]["tools"]
    described = {t["name"]: " ".join(t["description"].split()) for t in tools}
    assert "edit_page" in described["read_page"] and "partial" in described["read_page"]
    assert "never send a section" in described["update_page"]
    read_only = {t["name"] for t in tools if (t.get("annotations") or {}).get("readOnlyHint")}
    assert {"find_passages", "get_page_outline", "read_page"} <= read_only


# ── get_page_outline ───────────────────────────────────────────────────────


async def test_outline_lists_the_sections_read_page_can_return(auth_client):
    page = await _create_page(auth_client, "Runbook", RUNBOOK)
    outline = await _ok(auth_client, "get_page_outline", {"slug": page["slug"]})
    assert (outline["slug"], outline["title"], outline["version"]) == (page["slug"], "Runbook", page["version"])
    assert [(s["level"], s["heading"], s["anchor"]) for s in outline["sections"]] == [
        (1, "Deploy", "deploy"), (2, "Rollback", "rollback"), (3, "Database", "database"),
        (2, "Rollback", "rollback-1"), (1, "After", "after"),
    ]
    for s in outline["sections"]:
        part = await _ok(auth_client, "read_page", {"slug": page["slug"], "section": s["anchor"]})
        assert len(part["content_md"]) == s["chars"]


# 引用和提示框裡的標題不能單獨讀取，但仍會占用編號
_NESTED_IDS = {"引用裡的標題", "警告裡的標題"}


@pytest.mark.parametrize("case", ANCHOR_CASES, ids=[c["ids"][0] for c in ANCHOR_CASES])
async def test_outline_anchors_match_the_viewer(auth_client, case):
    page = await _create_page(auth_client, "Anchors", case["markdown"])
    outline = await _ok(auth_client, "get_page_outline", {"slug": page["slug"]})
    assert [s["anchor"] for s in outline["sections"]] == [i for i in case["ids"] if i not in _NESTED_IDS]


async def test_outline_of_a_page_without_headings_is_empty(auth_client):
    page = await _create_page(auth_client, "Flat", "plain text")
    assert (await _ok(auth_client, "get_page_outline", {"slug": page["slug"]}))["sections"] == []


async def test_outline_and_sections_of_an_unreadable_page_are_not_found(auth_client, db):
    async with await _other_user_client(db, "mcp_outline_owner") as owner:
        hidden = await _create_page(owner, "Private", "# Secret heading\n\nx")
    await _restrict_to(db, hidden["id"], await _user_id(db, "mcp_outline_owner"))
    for name, args in (("get_page_outline", {}), ("read_page", {"section": "nope"})):
        text = _error_text(await _call(auth_client, name, {"slug": hidden["slug"], **args}))
        assert text == _error_text(await _call(auth_client, name, {"slug": "doesNotExist", **args}))


# ── search_pages path ──────────────────────────────────────────────────────


async def test_search_hits_carry_the_titles_of_their_ancestors(auth_client):
    root = await _create_page(auth_client, "Handbook", "numbatword")
    team = await _create_page(auth_client, "Team", parent_id=root["id"])
    leaf = await _create_page(auth_client, "Leaf", "numbatword", parent_id=team["id"])
    body = await _ok(auth_client, "search_pages", {"query": "numbatword"})
    assert {h["slug"]: h["path"] for h in body["results"]} == {
        root["slug"]: [], leaf["slug"]: ["Handbook", "Team"],
    }


async def test_search_hit_path_leaves_out_ancestors_the_user_cannot_read(auth_client, db):
    async with await _other_user_client(db, "mcp_path_owner") as owner:
        root = await _create_page(owner, "Open root")
        secret = await _create_page(owner, "Secret project", parent_id=root["id"])
        leaf = await _create_page(owner, "Open leaf", "bilbyword", parent_id=secret["id"])
    await _restrict_to(db, secret["id"], await _user_id(db, "mcp_path_owner"))
    # 子頁自己的 ACL 會取代父頁的限制
    await _restrict_to(db, leaf["id"], await _user_id(db, "testuser"))

    body = await _ok(auth_client, "search_pages", {"query": "bilbyword"})
    assert [(h["slug"], h["path"]) for h in body["results"]] == [(leaf["slug"], ["Open root"])]


async def test_rest_search_results_have_no_path(auth_client):
    await _create_page(auth_client, "Plain", "potorooword")
    results = (await auth_client.get("/api/search", params={"q": "potorooword"})).json()["results"]
    assert len(results) == 1
    assert "path" not in results[0]
