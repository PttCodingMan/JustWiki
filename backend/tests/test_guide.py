"""The built-in guide: one tree per UI language, all with the same pages."""
import re
from pathlib import Path

from app.guide import GUIDE_DIR, GUIDE_LANGUAGES, GUIDE_PAGES, read_guide_page

LOCALES_DIR = Path(__file__).resolve().parents[2] / "frontend" / "src" / "locales"
WIKILINK = re.compile(r"!?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")
# Longest fences first, so a ```` block showing a ``` example goes as a whole.
CODE = re.compile(r"````.*?````|```.*?```|`[^`\n]*`", re.S)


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
