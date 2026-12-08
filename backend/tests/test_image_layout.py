"""圖片排版屬性 `![alt](src){.wrap-left width=40% rotate=90 tilt=-3}` 在匯出與搜尋摘要的行為；
語法與白名單和 frontend/src/lib/imageLayout.js 一致。"""
import pytest

from app.services.image_layout import split_layout_suffix
from app.services.markdown_text import markdown_to_plain


def test_split_layout_suffix_reads_whitelisted_attributes():
    assert split_layout_suffix("{.wrap-left width=40% rotate=90 tilt=-3} after") == (
        {"wrap": "left", "width": 40, "rotate": 90, "tilt": -3},
        " after",
    )


def test_split_layout_suffix_drops_values_outside_the_whitelist():
    layout, rest = split_layout_suffix("{.wrap-right width=5% rotate=45 tilt=46 color=red}")
    assert layout == {"wrap": "right", "width": 0, "rotate": 0, "tilt": 0}
    assert rest == ""


def test_split_layout_suffix_leaves_ordinary_braces_alone():
    assert split_layout_suffix("{see note}") is None
    assert split_layout_suffix('{width=40%" onload="x}') is None
    assert split_layout_suffix("{width=40%;background:url(x)}") is None
    assert split_layout_suffix(" {.center}") is None


def test_search_snippets_do_not_show_layout_attributes():
    text = "Intro ![Cat](/a.png){.wrap-left width=40%} and more {see note}"
    assert markdown_to_plain(text) == "Intro Cat and more {see note}"


async def _export(auth_client, content_md):
    created = await auth_client.post("/api/pages", json={"title": "Layout", "content_md": content_md})
    response = await auth_client.get(f"/api/export/page/{created.json()['slug']}")
    assert response.status_code == 200
    return response.text


@pytest.mark.asyncio
async def test_export_wraps_laid_out_images_like_the_viewer(auth_client):
    body = await _export(auth_client, "![Cat](/x.png){.wrap-right width=40% rotate=270 tilt=2} Text")
    assert (
        '<span class="jw-img jw-img--wrap-right jw-img--r270" style="--jw-img-width:40%;--jw-img-tilt:2deg">'
        '<span class="jw-img-box"><img src="/x.png" alt="Cat" /></span></span> Text'
    ) in body
    assert "{.wrap-right" not in body
    # 匯出檔沒有前端程式，轉 90° 的外框要靠匯出檔自己帶的小段腳本量尺寸
    assert "--jw-img-ratio" in body
    assert "--jw-img-shape" in body
    assert ".jw-img--wrap-right" in body


@pytest.mark.asyncio
async def test_export_leaves_plain_images_unchanged(auth_client):
    body = await _export(auth_client, "![Cat](/x.png) {see note}")
    assert '<p><img src="/x.png" alt="Cat" /> {see note}</p>' in body


def test_split_layout_suffix_accepts_tilts_up_to_45_degrees():
    assert split_layout_suffix("{tilt=30}")[0]["tilt"] == 30
    assert split_layout_suffix("{tilt=-45}")[0]["tilt"] == -45
    assert split_layout_suffix("{tilt=45.5}")[0]["tilt"] == 0
