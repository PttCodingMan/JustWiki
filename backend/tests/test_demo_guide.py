"""The demo's guide: one tree per UI language, all with the same pages, rooted at that language's tour."""
import importlib.util
import re
from pathlib import Path

from app.services.media_ref import extract_media_filenames
from app.welcome import read_welcome_page
from demo.guide import GUIDE_DIR, GUIDE_LANGUAGES, GUIDE_PAGES, LANGUAGE_LABELS, language_bar, read_guide_page

BACKEND_DIR = Path(__file__).resolve().parents[1]
LOCALES_DIR = BACKEND_DIR.parent / "frontend" / "src" / "locales"
DOCS_IMAGES_DIR = BACKEND_DIR.parent / "docs" / "images"
WIKILINK = re.compile(r"!?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")
# Longest fences first, so a ```` block showing a ``` example goes as a whole.
CODE = re.compile(r"````.*?````|```.*?```|`[^`\n]*`", re.S)
# 以其他 wiki 名稱開頭的表格列：「為什麼選 JustWiki」比較表只放導覽頁
COMPARISON_ROW = re.compile(r"^\|\s*(HackMD|Obsidian|Notion|Outline|Wiki\.js|BookStack)\b", re.M)
# 導覽頁的開場依語言放不同的截圖（hero.png / hero-en.png），其他媒體各語言要一致
HERO = re.compile(r"hero[^/]*\.png")
DEMO_SITE_PAGE = "https://justwiki.cc/page/"


def guide_slug(lang, name):
    """The demo build's slug for a guide page (scripts/build_static_demo.py is not a package)."""
    spec = importlib.util.spec_from_file_location(
        "build_static_demo", BACKEND_DIR / "scripts" / "build_static_demo.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module._guide_slug(lang, name)


def link_targets(content):
    """Pages a guide page links to, ignoring syntax examples in code."""
    return {m.strip() for m in WIKILINK.findall(CODE.sub("", content))}


def shown_media(lang, name):
    return extract_media_filenames(CODE.sub("", read_guide_page(lang, name)[1]))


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


def test_the_tour_is_the_root_of_each_tree():
    assert [name for name, parent in GUIDE_PAGES if parent is None] == ["tour"]


def test_each_letter_links_to_its_language_tour_on_the_demo_site():
    for lang in GUIDE_LANGUAGES:
        content = read_welcome_page(lang)[1]
        assert DEMO_SITE_PAGE + guide_slug(lang, "tour") in content, lang


def test_only_the_tour_compares_justwiki_with_other_wikis():
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            content = read_guide_page(lang, name)[1]
            found = COMPARISON_ROW.search(content)
            assert bool(found) == (name == "tour"), (lang, name)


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


def test_guide_pages_show_only_media_the_demo_has():
    available = {"logo.png"} | {p.name for p in DOCS_IMAGES_DIR.iterdir() if p.is_file()}
    for lang in GUIDE_LANGUAGES:
        for name, _ in GUIDE_PAGES:
            shown = shown_media(lang, name)
            assert shown <= available, (lang, name, shown - available)


def test_every_guide_page_shows_the_same_media_in_every_language():
    reference = GUIDE_LANGUAGES[0]
    for name, _ in GUIDE_PAGES:
        expected = {f for f in shown_media(reference, name) if not HERO.fullmatch(f)}
        for lang in GUIDE_LANGUAGES[1:]:
            shown = {f for f in shown_media(lang, name) if not HERO.fullmatch(f)}
            assert shown == expected, (lang, name)


def test_language_labels_match_the_language_menu():
    i18n = (BACKEND_DIR.parent / "frontend" / "src" / "i18n.js").read_text(encoding="utf-8")
    menu = dict(re.findall(r"\{ code: '([^']+)', label: '([^']+)' \}", i18n))
    assert menu == LANGUAGE_LABELS


def test_language_bar_links_the_same_page_in_the_other_languages():
    for lang in GUIDE_LANGUAGES:
        bar = language_bar(lang, "links", guide_slug)
        linked = set(re.findall(r"\]\(/page/([^)]+)\)", bar))
        assert linked == {f"{guide_slug(other, 'links')}?lang={other}" for other in GUIDE_LANGUAGES if other != lang}
        assert LANGUAGE_LABELS[lang] in bar and f"[{LANGUAGE_LABELS[lang]}]" not in bar
