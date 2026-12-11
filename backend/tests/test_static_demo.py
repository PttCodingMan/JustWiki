"""The static demo: the built-in guide, opening on the tour with a demo-only intro."""
import json
import os
import subprocess
import sys
from pathlib import Path

from app.guide import GUIDE_LANGUAGES, GUIDE_PAGES, read_guide_page
from app.services.media_ref import extract_media_filenames
from tests.test_guide import CODE, link_targets

BACKEND_DIR = Path(__file__).resolve().parents[1]
DEMO_INTRO_DIR = BACKEND_DIR / "app" / "seed" / "demo"
DOCS_IMAGES_DIR = BACKEND_DIR.parent / "docs" / "images"


def intro(lang):
    return (DEMO_INTRO_DIR / f"{lang}.md").read_text(encoding="utf-8")


def test_every_ui_language_has_a_demo_intro():
    assert {p.stem for p in DEMO_INTRO_DIR.glob("*.md")} == set(GUIDE_LANGUAGES)


def test_demo_intros_link_the_same_guide_pages_in_every_language():
    names = {name for name, _ in GUIDE_PAGES}
    expected = link_targets(intro(GUIDE_LANGUAGES[0]))
    assert expected and expected <= names
    for lang in GUIDE_LANGUAGES:
        content = intro(lang)
        assert not content.startswith("# "), lang
        assert link_targets(content) == expected, lang


def test_demo_intros_show_screenshots_from_the_docs():
    for lang in GUIDE_LANGUAGES:
        shown = extract_media_filenames(CODE.sub("", intro(lang)))
        assert shown, lang
        assert all((DOCS_IMAGES_DIR / name).is_file() for name in shown), (lang, shown)


def read_snapshot(api_root, path):
    return json.loads((api_root / f"{path}.json").read_text(encoding="utf-8"))["data"]


def test_the_demo_opens_on_the_tour_with_its_intro(tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html>", encoding="utf-8")
    subprocess.run(
        [sys.executable, "scripts/build_static_demo.py", str(tmp_path)],
        cwd=BACKEND_DIR,
        env={**os.environ, "PYTHONPATH": "."},
        check=True,
        capture_output=True,
    )
    api_root = tmp_path / "demo-api"
    settings = read_snapshot(api_root, "settings")
    searchable = {p["slug"]: p for p in json.loads((api_root / "_search.json").read_text(encoding="utf-8"))}

    assert set(settings["demo_home_slugs"]) == set(GUIDE_LANGUAGES)
    for lang in GUIDE_LANGUAGES:
        slug = settings["demo_home_slugs"][lang]
        tour = read_snapshot(api_root, f"pages/{slug}")
        assert tour["title"] == read_guide_page(lang, "tour")[0]
        assert tour["content_md"].startswith(intro(lang).split("\n", 1)[0]), lang
        assert link_targets(tour["content_md"]) <= set(searchable), lang
        assert "Outline" in searchable[slug]["content_md"], lang
        # guide 根頁仍是那封信，側欄才會照舊收合其他語言的導覽樹
        assert settings["guide_home_slugs"][lang] != slug
        for name in extract_media_filenames(tour["content_md"]):
            assert (tmp_path / "api" / "media" / name).is_file(), (lang, name)
