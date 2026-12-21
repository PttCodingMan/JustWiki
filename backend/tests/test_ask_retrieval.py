"""Passage retrieval for the built-in Q&A: spoken questions reach the right
section, only readable pages are used, and unrelated questions find nothing."""
import pytest

from app.config import settings
from app.database import get_db
from app.services import ask_retrieval
from app.services.acl import invalidate_readable_cache
from app.services.ask_retrieval import question_terms, retrieve_passages

from tests.ask_corpus import CORPUS


@pytest.fixture
async def corpus(auth_client, db):
    """The corpus as the only live pages of the wiki. {title: page}."""
    await db.execute("UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE deleted_at IS NULL")
    await db.commit()
    pages = {}
    for title, content in CORPUS.items():
        res = await auth_client.post("/api/pages", json={"title": title, "content_md": content})
        assert res.status_code in (200, 201), res.text
        pages[title] = res.json()
    invalidate_readable_cache()
    return pages


def _terms(question):
    return [t.text for t in question_terms(question)]


def test_question_terms_drop_question_words_and_particles():
    terms = _terms("小孩燙到怎麼辦")
    assert {"小孩", "燙到", "燙", "孩"} <= set(terms)
    assert not {"怎麼", "麼辦", "怎", "辦"} & set(terms)


def test_question_terms_do_not_join_words_across_a_removed_particle():
    assert "水喝" in _terms("沒水喝的時候")
    assert "喝時" not in _terms("沒水喝的時候")


def test_question_terms_keep_ascii_words_and_drop_english_stopwords():
    assert _terms("How do I use an AED?") == ["use", "aed"]


def test_question_terms_never_carry_like_wildcards():
    assert _terms("100% _ \\") == ["100"]


def test_question_terms_are_capped():
    assert len(question_terms("防災" + "".join(chr(0x4E00 + i) for i in range(300)))) == ask_retrieval.MAX_TERMS


def test_question_without_usable_terms_has_no_terms():
    assert question_terms("怎麼辦？") == []


# (question, page, heading or None for any passage of the page, whether that
# page must also rank first)
SPOKEN_QUESTIONS = [
    ("小孩燙到怎麼辦", "燒燙傷急救", None, True),
    ("被熱水燙傷要沖水沖多久", "燒燙傷急救", "沖", True),
    ("流血流不停要怎麼處理", "出血與止血", "直接加壓止血", True),
    ("一個人一天要準備多少水才夠喝", "飲用水儲備", "要準備多少", True),
    ("家裡突然沒電了冰箱的東西怎麼辦", "停電應變", "冰箱裡的食物", True),
    ("地震的時候要躲哪裡", "地震避難", "地震發生時", True),
    ("有人昏倒沒呼吸要怎麼救", "心肺復甦術", "確認反應與呼吸", True),
    ("避難包要幫嬰兒準備什麼", "避難包清單", "嬰幼兒用品", True),
    ("CPR 要壓多深", "心肺復甦術", "胸部按壓", True),
    # 不乾淨 shares only single characters with the page's wording (來源不明, 淨水),
    # so another page's 乾淨的紗布 ranks ahead of it.
    ("水不乾淨可以喝嗎", "飲用水儲備", "緊急淨水", False),
]


@pytest.mark.parametrize(
    "question,title,heading,ranks_first", SPOKEN_QUESTIONS, ids=[q[0] for q in SPOKEN_QUESTIONS]
)
async def test_spoken_question_reaches_the_right_passage(
    corpus, auth_user, db, question, title, heading, ranks_first
):
    passages = await retrieve_passages(db, auth_user["user"], question)
    assert any(
        p.title == title and (heading is None or p.headings[-1:] == (heading,)) for p in passages
    ), [(p.title, p.headings) for p in passages]
    if ranks_first:
        assert passages[0].title == title


# Retrieval only stops questions that share no wording with the wiki. One that
# shares words but has no answer there is left to the prompt's refusal rule.
@pytest.mark.parametrize("question", ["股票怎麼買", "今天晚餐吃什麼", "What is the capital of France?"])
async def test_unrelated_question_retrieves_nothing(corpus, auth_user, db, question):
    assert await retrieve_passages(db, auth_user["user"], question) == []


async def test_passage_comes_from_the_matching_section_not_the_page_start(corpus, auth_user, db):
    passages = await retrieve_passages(db, auth_user["user"], "避難包要幫嬰兒準備什麼")
    target = next(p for p in passages if p.headings[-1:] == ("嬰幼兒用品",))
    assert "奶粉" in target.text
    assert target.anchor == "嬰幼兒用品"
    assert target.slug == corpus["避難包清單"]["slug"]
    assert CORPUS["避難包清單"].index("奶粉") > settings.ASK_CONTEXT_CHARS


async def test_passages_stay_within_the_context_budget(corpus, auth_user, db, monkeypatch):
    monkeypatch.setattr(settings, "ASK_CONTEXT_CHARS", 200)
    monkeypatch.setattr(settings, "ASK_PASSAGE_CHARS", 120)
    passages = await retrieve_passages(db, auth_user["user"], "避難包物品要怎麼準備和檢查")
    assert passages
    assert all(len(p.text) <= 120 for p in passages)
    assert sum(len(p.text) for p in passages) <= 200


async def test_passage_count_is_capped(corpus, auth_user, db, monkeypatch):
    monkeypatch.setattr(settings, "ASK_MAX_PASSAGES", 2)
    assert len(await retrieve_passages(db, auth_user["user"], "避難包物品要怎麼準備和檢查")) == 2


async def test_long_section_is_cut_at_paragraphs(auth_client, auth_user, db, corpus, monkeypatch):
    monkeypatch.setattr(settings, "ASK_PASSAGE_CHARS", 60)
    body = "\n\n".join(f"發電機第 {n} 點：使用時放在室外通風處，遠離門窗。" for n in range(1, 6))
    await auth_client.post("/api/pages", json={"title": "發電機安全", "content_md": f"## 使用須知\n\n{body}"})
    invalidate_readable_cache()
    passages = await retrieve_passages(db, auth_user["user"], "發電機要放哪裡")
    assert len(passages) > 1
    assert all(p.anchor == "使用須知" and len(p.text) <= 60 for p in passages)
    assert all(p.text.startswith("發電機第") for p in passages)


async def test_passages_of_a_page_keep_document_order(corpus, auth_user, db):
    passages = [p for p in await retrieve_passages(db, auth_user["user"], "燙傷怎麼處理") if p.title == "燒燙傷急救"]
    order = [p.headings[-1] for p in passages if p.headings]
    steps = [h for h in ["沖", "脫", "泡", "蓋", "送"] if h in order]
    assert [h for h in order if h in steps] == steps
    assert len(steps) >= 3


async def test_restricted_page_is_never_retrieved(corpus, auth_client, auth_user, admin_user, db):
    res = await auth_client.post("/api/pages", json={
        "title": "發電機存放位置", "content_md": "## 位置\n\n發電機鎖在地下室 B2 的儲藏間。",
    })
    page_id = res.json()["id"]
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'read')",
        (page_id, admin_user["user"]["id"]),
    )
    await db.commit()
    invalidate_readable_cache()

    denied = await retrieve_passages(db, auth_user["user"], "發電機放在哪裡")
    assert all(p.title != "發電機存放位置" and "B2" not in p.text for p in denied)
    allowed = await retrieve_passages(db, admin_user["user"], "發電機放在哪裡")
    assert allowed and allowed[0].title == "發電機存放位置"


async def test_deleted_page_is_not_retrieved(corpus, auth_client, auth_user, db):
    await auth_client.delete(f"/api/pages/{corpus['地震避難']['slug']}")
    invalidate_readable_cache()
    passages = await retrieve_passages(db, auth_user["user"], "地震的時候要躲哪裡")
    assert all(p.title != "地震避難" for p in passages)
