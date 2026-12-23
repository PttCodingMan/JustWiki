"""Heading anchors and sections computed on the backend.

The anchors must equal the ids the viewer gives headings
(`headingIdsRule` in frontend/src/lib/markdown.js); both sides are checked
against tests/fixtures/ask/heading_anchors.json.
"""
import json
import time
from pathlib import Path

import pytest

from app.services.markdown_text import heading_ids, heading_sections, page_sections

ANCHOR_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "ask" / "heading_anchors.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", ANCHOR_CASES, ids=[c["ids"][0] for c in ANCHOR_CASES])
def test_heading_ids_match_the_viewer(case):
    assert heading_ids(case["markdown"]) == case["ids"]


def test_repeated_headings_skip_ids_that_are_already_taken():
    assert heading_ids("## x\n\n## x-1\n\n## x\n\n## x\n\n## x-1\n") == ["x", "x-1", "x-2", "x-3", "x-1-1"]


def test_thousands_of_repeated_headings_get_their_ids_in_linear_time():
    started = time.perf_counter()
    ids = heading_ids("# x\n\n" * 20_000)
    assert ids[-1] == "x-19999"
    # 每個標題都從 1 開始找編號時要十幾秒，現在約 0.4 秒
    assert time.perf_counter() - started < 5


def test_nested_heading_takes_its_id_before_a_later_top_level_one():
    sections = heading_sections("## 第一段\n\n> ## 引用裡的標題\n\n## 引用裡的標題\n\n內容\n")
    assert [s.anchor for s in sections] == ["第一段", "引用裡的標題-1"]


def test_sections_carry_the_heading_path_and_body_without_the_heading_line():
    text = (
        "前言段落\n\n"
        "# 燒燙傷\n\n總說明\n\n"
        "## 沖\n\n用流動的冷水沖 15 分鐘。\n\n"
        "### 注意\n\n不要用冰塊。\n\n"
        "## 脫\n\n在水中脫掉衣物。\n"
    )
    sections = heading_sections(text)
    assert [(s.headings, s.anchor, s.text) for s in sections] == [
        ((), "", "前言段落"),
        (("燒燙傷",), "燒燙傷", "總說明"),
        (("燒燙傷", "沖"), "沖", "用流動的冷水沖 15 分鐘。"),
        (("燒燙傷", "沖", "注意"), "注意", "不要用冰塊。"),
        (("燒燙傷", "脫"), "脫", "在水中脫掉衣物。"),
    ]


def test_heading_text_is_plain_while_the_anchor_follows_the_source():
    [section] = heading_sections("## **沖水** [[abc12345|步驟]]\n\n內容\n")
    assert section.headings == ("沖水 步驟",)
    assert section.anchor == "沖水-abc12345步驟"


def test_a_page_without_headings_is_one_section():
    assert [(s.headings, s.anchor, s.text) for s in heading_sections("只有一段\n\n第二段")] == [
        ((), "", "只有一段\n\n第二段")
    ]


def test_headings_inside_code_fences_do_not_split():
    sections = heading_sections("## 指令\n\n```\n# 這是註解\n```\n")
    assert len(sections) == 1
    assert "# 這是註解" in sections[0].text


@pytest.mark.parametrize("char", ["\u2028", "\x0b", "\x85"], ids=ascii)
def test_heading_sections_do_not_count_other_separators_as_line_ends(char):
    sections = heading_sections(f"前言{char}同一行\n\n## A\n\n甲\n\n## B\n\n乙\n")
    assert [(s.anchor, s.text) for s in sections] == [("", f"前言{char}同一行"), ("a", "甲"), ("b", "乙")]


def _sections(text):
    sections = page_sections(text)
    assert all(s.text in text for s in sections)
    return [(s.level, s.heading, s.anchor, s.text) for s in sections]


def test_page_sections_run_to_the_next_heading_of_the_same_or_a_higher_level():
    text = "前言\n\n# A\n\na\n\n## B\n\nb\n\n### C\n\nc\n\n## D\n\nd\n\n# E\n\ne"
    assert _sections(text) == [
        (1, "A", "a", "# A\n\na\n\n## B\n\nb\n\n### C\n\nc\n\n## D\n\nd\n\n"),
        (2, "B", "b", "## B\n\nb\n\n### C\n\nc\n\n"),
        (3, "C", "c", "### C\n\nc\n\n"),
        (2, "D", "d", "## D\n\nd\n\n"),
        (1, "E", "e", "# E\n\ne"),
    ]


@pytest.mark.parametrize("newline", ["\r\n", "\r", "\n"], ids=["crlf", "cr", "lf"])
def test_page_sections_keep_the_line_endings_of_the_page(newline):
    text = newline.join(["intro", "", "## A", "", "one  ", "two", "", "## B", "", "end", ""])
    assert _sections(text) == [
        (2, "A", "a", newline.join(["## A", "", "one  ", "two", "", ""])),
        (2, "B", "b", newline.join(["## B", "", "end", ""])),
    ]


@pytest.mark.parametrize("char", ["\u2028", "\u2029", "\x0b", "\x0c", "\x1c", "\x85"], ids=ascii)
def test_page_sections_do_not_count_other_separators_as_line_ends(char):
    text = f"before{char}still the same line\n\n## A\n\none{char}two\n\n## B\n\nend\n"
    assert _sections(text) == [
        (2, "A", "a", f"## A\n\none{char}two\n\n"),
        (2, "B", "b", "## B\n\nend\n"),
    ]


def test_page_sections_include_the_underline_of_setext_headings():
    assert _sections("標題\n====\n\n內容\n\n次標題\n----\n\n更多\n") == [
        (1, "標題", "標題", "標題\n====\n\n內容\n\n次標題\n----\n\n更多\n"),
        (2, "次標題", "次標題", "次標題\n----\n\n更多\n"),
    ]


def test_page_sections_ignore_hash_lines_in_code_fences():
    text = "## 指令\n\n```sh\n# 註解\n## 也是註解\n```\n\n後面\n"
    assert _sections(text) == [(2, "指令", "指令", text)]


def test_page_sections_tell_repeated_headings_apart():
    assert _sections("## x\n\none\n\n## x\n\ntwo\n") == [
        (2, "x", "x", "## x\n\none\n\n"),
        (2, "x", "x-1", "## x\n\ntwo\n"),
    ]


def test_page_sections_leave_out_nested_headings_which_still_take_their_ids():
    text = "## 第一段\n\n> # 注意\n\n:::warning\n## 注意\n:::\n\n## 注意\n\n內容\n"
    assert _sections(text) == [
        (2, "第一段", "第一段", "## 第一段\n\n> # 注意\n\n:::warning\n## 注意\n:::\n\n"),
        (2, "注意", "注意-2", "## 注意\n\n內容\n"),
    ]


def test_page_without_headings_has_no_page_sections():
    assert page_sections("只有一段") == []
    assert page_sections("") == []
