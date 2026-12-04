"""The static demo's HTML entry points, sitemap and robots.txt."""
import re
import xml.etree.ElementTree as ET

import pytest

from scripts.build_static_demo import write_static_pages

SITE = "https://demo.example"
SHELL = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>JustWiki</title>
  </head>
  <body><div id="root"></div></body>
</html>
"""
SITEMAP_NS = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}


def page(slug, title, content_md="Body text."):
    return {"slug": slug, "title": title, "content_md": content_md}


@pytest.fixture
def dist(tmp_path):
    (tmp_path / "index.html").write_text(SHELL, encoding="utf-8")
    return tmp_path


def head_of(path):
    html = path.read_text(encoding="utf-8")
    title = re.search(r"<title>(.*?)</title>", html).group(1)
    attrs = {}
    for tag in re.findall(r"<(?:meta|link)\b[^>]*>", html):
        key = re.search(r'(?:name|property|rel)="([^"]+)"', tag)
        value = re.search(r'(?:content|href)="([^"]*)"', tag)
        if key and value:
            attrs[key.group(1)] = value.group(1)
    return title, attrs


def test_home_page_describes_the_project_and_points_at_the_site_root(dist):
    write_static_pages(dist, SITE, [page("Abc123", "Admin Guide")])

    title, attrs = head_of(dist / "index.html")
    assert title.startswith("JustWiki")
    assert "self-hosted wiki" in attrs["description"]
    assert attrs["canonical"] == f"{SITE}/"
    assert attrs["og:url"] == f"{SITE}/"
    assert attrs["og:image"] == f"{SITE}/logo.png"


def test_each_page_gets_its_own_entry_point_with_its_own_metadata(dist):
    write_static_pages(dist, SITE, [
        page("Abc123", "Admin Guide", "# Admin Guide\n\nSet up **SSO** and [LDAP](https://x.example)."),
        page("Xyz789", "Developer Guide"),
    ])

    title, attrs = head_of(dist / "page" / "Abc123.html")
    assert title == "Admin Guide - JustWiki"
    assert attrs["og:title"] == "Admin Guide - JustWiki"
    assert attrs["description"] == "Admin Guide Set up SSO and LDAP."
    assert attrs["og:description"] == attrs["description"]
    assert attrs["canonical"] == f"{SITE}/page/Abc123"
    assert attrs["og:url"] == f"{SITE}/page/Abc123"
    assert head_of(dist / "page" / "Xyz789.html")[1]["canonical"] == f"{SITE}/page/Xyz789"


def test_page_entry_point_keeps_the_app_shell(dist):
    write_static_pages(dist, SITE, [page("Abc123", "Admin Guide")])

    html = (dist / "page" / "Abc123.html").read_text(encoding="utf-8")
    assert '<div id="root"></div>' in html
    assert html.count("<title>") == 1


def test_long_page_description_is_cut_at_a_readable_length(dist):
    write_static_pages(dist, SITE, [page("Abc123", "Long", "word " * 200)])

    description = head_of(dist / "page" / "Abc123.html")[1]["description"]
    assert len(description) <= 160
    assert description.endswith("…")


def test_page_metadata_is_html_escaped(dist):
    write_static_pages(dist, SITE, [page("Abc123", 'Tips & "tricks" <b>', "a < b & c")])

    html = (dist / "page" / "Abc123.html").read_text(encoding="utf-8")
    assert "<title>Tips &amp; &quot;tricks&quot; &lt;b&gt; - JustWiki</title>" in html
    assert 'content="a &lt; b &amp; c"' in html


def test_sitemap_lists_the_home_page_and_every_page(dist):
    write_static_pages(dist, SITE, [page("Abc123", "A"), page("Xyz789", "B")])

    root = ET.parse(dist / "sitemap.xml").getroot()
    locs = [loc.text for loc in root.findall("sm:url/sm:loc", SITEMAP_NS)]
    assert locs == [f"{SITE}/", f"{SITE}/page/Abc123", f"{SITE}/page/Xyz789"]


def test_robots_txt_allows_crawling_and_points_at_the_sitemap(dist):
    write_static_pages(dist, SITE, [])

    robots = (dist / "robots.txt").read_text(encoding="utf-8").splitlines()
    assert "Allow: /" in robots
    assert f"Sitemap: {SITE}/sitemap.xml" in robots


def test_unknown_paths_fall_back_to_the_home_page_shell(dist):
    write_static_pages(dist, SITE, [page("Abc123", "A")])

    assert (dist / "404.html").read_text(encoding="utf-8") == (dist / "index.html").read_text(encoding="utf-8")


def test_site_url_with_or_without_trailing_slash_gives_the_same_urls(tmp_path):
    outputs = []
    for site in (SITE, f"{SITE}/"):
        out = tmp_path / str(len(outputs))
        out.mkdir()
        (out / "index.html").write_text(SHELL, encoding="utf-8")
        write_static_pages(out, site, [page("Abc123", "A")])
        outputs.append((out / "sitemap.xml").read_text(encoding="utf-8"))
    assert outputs[0] == outputs[1]


def test_missing_site_url_is_rejected(dist):
    with pytest.raises(ValueError, match="DEMO_SITE_URL"):
        write_static_pages(dist, "", [])


def test_shell_without_the_placeholder_title_is_rejected(dist):
    (dist / "index.html").write_text(SHELL.replace("<title>JustWiki</title>", ""), encoding="utf-8")
    with pytest.raises(ValueError, match="<title>JustWiki</title>"):
        write_static_pages(dist, SITE, [])
