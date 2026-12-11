"""The built-in guide: one tree per UI language, all with the same pages."""
import json
import re
from pathlib import Path

from app.guide import GUIDE_DIR, GUIDE_LANGUAGES, GUIDE_MEDIA_DIR, GUIDE_PAGES, read_guide_page
from app.services.media_ref import extract_media_filenames

LOCALES_DIR = Path(__file__).resolve().parents[2] / "frontend" / "src" / "locales"
WIKILINK = re.compile(r"!?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")
# Longest fences first, so a ```` block showing a ``` example goes as a whole.
CODE = re.compile(r"````.*?````|```.*?```|`[^`\n]*`", re.S)
# 以其他 wiki 名稱開頭的表格列：「為什麼選 JustWiki」比較表只放 demo 開場，
# 不放進團隊 wiki 一開始就有的導覽
COMPARISON_ROW = re.compile(r"^\|\s*(Outline|Wiki\.js|BookStack|Notion)\b", re.M)


def locale_string(lang, key):
    value = json.loads((LOCALES_DIR / f"{lang}.json").read_text(encoding="utf-8"))
    for part in key.split("."):
        value = value[part]
    return value


def link_targets(content):
    """Pages a guide page links to, ignoring syntax examples in code."""
    return {m.strip() for m in WIKILINK.findall(CODE.sub("", content))}


def test_every_ui_language_has_a_guide_tree():
    ui_languages = {p.stem for p in LOCALES_DIR.glob("*.json")}
    assert ui_languages, "frontend locales not found"
    assert set(GUIDE_LANGUAGES) == ui_languages


def test_every_language_has_exactly_the_guide_pages():
    names = sorted(name for name, _ in GUIDE_PAGES)
    for lang in GUIDE_LANGUAGES:
        files = sorted(p.stem for p in (GUIDE_DIR / lang).glob("*.md"))
        assert files == names, lang


def test_guide_pages_have_a_title_and_link_only_to_guide_pages():
    names = {name for name, _ in GUIDE_PAGES}
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            title, content = read_guide_page(lang, name)
            assert title.strip(), (lang, name)
            assert content.strip(), (lang, name)
            assert not content.startswith("# "), (lang, name)
            targets = link_targets(content)
            assert targets <= names, (lang, name, targets - names)


def test_the_letter_tells_readers_where_to_write_their_own_version():
    for lang in GUIDE_LANGUAGES:
        content = read_guide_page(lang, "index")[1]
        assert locale_string(lang, "pageView.moreActions") in content, lang
        assert locale_string(lang, "pageView.copyToNewPage") in content, lang
        assert {"tour", "quick-start"} <= link_targets(content), lang


def test_no_guide_page_compares_justwiki_with_other_wikis():
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            content = read_guide_page(lang, name)[1]
            assert not COMPARISON_ROW.search(content), (lang, name)
        assert "Outline" not in read_guide_page(lang, "tour")[1], lang


def test_every_guide_page_links_the_same_pages_in_every_language():
    reference = GUIDE_LANGUAGES[0]
    for name, _ in GUIDE_PAGES:
        expected = link_targets(read_guide_page(reference, name)[1])
        for lang in GUIDE_LANGUAGES[1:]:
            assert link_targets(read_guide_page(lang, name)[1]) == expected, (lang, name)


def test_parents_come_before_their_children():
    seen = set()
    for name, parent in GUIDE_PAGES:
        assert parent is None or parent in seen, name
        seen.add(name)
    assert sum(1 for _, parent in GUIDE_PAGES if parent is None) == 1


def test_guide_pages_show_only_media_that_ships_with_the_guide():
    shipped = {p.name for p in GUIDE_MEDIA_DIR.glob("*.jpg")} | {"logo.png"}
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            shown = extract_media_filenames(CODE.sub("", read_guide_page(lang, name)[1]))
            assert shown <= shipped, (lang, name, shown - shipped)


def test_every_guide_page_shows_the_same_media_in_every_language():
    reference = GUIDE_LANGUAGES[0]
    for name, _ in GUIDE_PAGES:
        expected = extract_media_filenames(read_guide_page(reference, name)[1])
        for lang in GUIDE_LANGUAGES[1:]:
            assert extract_media_filenames(read_guide_page(lang, name)[1]) == expected, (lang, name)
