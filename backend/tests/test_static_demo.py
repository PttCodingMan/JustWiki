"""The static demo: one guide tree per language, rooted at and opening on its tour."""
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


SITE_URL = "https://demo.example.com/"


def build_demo(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>JustWiki</title>", encoding="utf-8")
    out = tmp_path / "site"
    pythonpath = os.pathsep.join(filter(None, [".", os.environ.get("PYTHONPATH")]))
    subprocess.run(
        [sys.executable, "scripts/build_static_demo.py", str(dist), str(out), SITE_URL],
        cwd=BACKEND_DIR,
        env={**os.environ, "PYTHONPATH": pythonpath},
        check=True,
        capture_output=True,
    )
    return out


def test_the_demo_opens_on_the_tour_at_the_root_without_the_letters(tmp_path):
    out = build_demo(tmp_path)
    api_root = out / "static-api"
    settings = read_snapshot(api_root, "settings")
    searchable = {p["slug"]: p for p in json.loads((api_root / "_search.json").read_text(encoding="utf-8"))}
    names = {name for name, _ in GUIDE_PAGES}

    # 那封信只屬於安裝好的 wiki，demo 不種；各語言的根頁是導覽頁，和安裝好的 wiki 裡的信同一個位置
    tours = {lang: guide_slug(lang, "tour") for lang in GUIDE_LANGUAGES}
    assert settings["welcome_page_slugs"] == tours
    assert settings["demo"] is True
    letters = {read_welcome_page(lang)[0] for lang in GUIDE_LANGUAGES}
    assert not letters & {p["title"] for p in searchable.values()}
    tree = read_snapshot(api_root, "pages/tree")
    assert [node["slug"] for node in tree] == [guide_slug(lang, "tour") for lang in GUIDE_LANGUAGES]

    for lang, slug in tours.items():
        tour = read_snapshot(api_root, f"pages/{slug}")
        assert tour["title"] == read_guide_page(lang, "tour")[0]
        assert "Outline" in tour["content_md"], lang
        assert "Outline" in searchable[slug]["content_md"], lang
        assert link_targets(tour["content_md"]) <= set(searchable), lang
        assert not link_targets(tour["content_md"]) & names, lang

    for page in searchable.values():
        for name in extract_media_filenames(CODE.sub("", page["content_md"])):
            assert (out / "api" / "media" / name).is_file(), (page["title"], name)

    # 首頁的搜尋引擎與社群預覽資料取英文導覽頁，每頁另有自己的入口
    home = (out / "index.html").read_text(encoding="utf-8")
    assert f'<link rel="canonical" href="{SITE_URL}" />' in home
    assert '<meta name="description" content="' in home
    assert (out / "page" / f"{tours['en']}.html").is_file()
