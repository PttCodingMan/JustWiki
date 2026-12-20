"""Heading anchors and sections computed on the backend.

The anchors must equal the ids the viewer gives headings
(`headingIdsRule` in frontend/src/lib/markdown.js); both sides are checked
against tests/fixtures/ask/heading_anchors.json.
"""
import json
from pathlib import Path

import pytest

from app.services.markdown_text import heading_ids, heading_sections

ANCHOR_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "ask" / "heading_anchors.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", ANCHOR_CASES, ids=[c["ids"][0] for c in ANCHOR_CASES])
def test_heading_ids_match_the_viewer(case):
    assert heading_ids(case["markdown"]) == case["ids"]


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
