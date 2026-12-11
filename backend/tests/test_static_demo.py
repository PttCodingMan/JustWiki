"""The static demo: the guide under each language's letter, opening on the tour."""
import json
import os
import subprocess
import sys
from pathlib import Path

from app.services.media_ref import extract_media_filenames
from app.welcome import read_welcome_page
from demo.guide import GUIDE_LANGUAGES, GUIDE_PAGES, read_guide_page
from tests.test_demo_guide import CODE, guide_slug, link_targets

BACKEND_DIR = Path(__file__).resolve().parents[1]


def read_snapshot(api_root, path):
    return json.loads((api_root / f"{path}.json").read_text(encoding="utf-8"))["data"]


def build_demo(out):
    (out / "index.html").write_text("<!doctype html>", encoding="utf-8")
    pythonpath = os.pathsep.join(filter(None, [".", os.environ.get("PYTHONPATH")]))
    subprocess.run(
        [sys.executable, "scripts/build_static_demo.py", str(out)],
        cwd=BACKEND_DIR,
        env={**os.environ, "PYTHONPATH": pythonpath},
        check=True,
        capture_output=True,
    )


def test_the_demo_opens_on_the_tour_and_keeps_the_letters_as_roots(tmp_path):
    build_demo(tmp_path)
    api_root = tmp_path / "demo-api"
    settings = read_snapshot(api_root, "settings")
    searchable = {p["slug"]: p for p in json.loads((api_root / "_search.json").read_text(encoding="utf-8"))}
    names = {name for name, _ in GUIDE_PAGES}

    assert set(settings["demo_home_slugs"]) == set(GUIDE_LANGUAGES)
    assert set(settings["welcome_page_slugs"]) == set(GUIDE_LANGUAGES)
    for lang in GUIDE_LANGUAGES:
        slug = settings["demo_home_slugs"][lang]
        assert slug == guide_slug(lang, "tour")
        tour = read_snapshot(api_root, f"pages/{slug}")
        assert tour["title"] == read_guide_page(lang, "tour")[0]
        assert "Outline" in tour["content_md"], lang
        assert "Outline" in searchable[slug]["content_md"], lang
        assert link_targets(tour["content_md"]) <= set(searchable), lang
        assert not link_targets(tour["content_md"]) & names, lang

        # 根頁仍是那封信，側欄才會照舊收合其他語言的導覽樹
        letter_slug = settings["welcome_page_slugs"][lang]
        assert letter_slug == guide_slug(lang, "index") != slug
        assert read_snapshot(api_root, f"pages/{letter_slug}")["title"] == read_welcome_page(lang)[0]

    for page in searchable.values():
        for name in extract_media_filenames(CODE.sub("", page["content_md"])):
            assert (tmp_path / "api" / "media" / name).is_file(), (page["title"], name)
