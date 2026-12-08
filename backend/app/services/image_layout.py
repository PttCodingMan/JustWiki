"""圖片排版屬性：``![alt](src){.wrap-left width=40% rotate=90 tilt=-3}``。

語法、白名單與輸出的 class／style 都要和 ``frontend/src/lib/imageLayout.js`` 一致，兩邊一起改。
"""
import re

from markdown_it.rules_core import StateCore

WRAP_CLASS = {"left": "wrap-left", "right": "wrap-right", "center": "center"}
_CLASS_WRAP = {cls: wrap for wrap, cls in WRAP_CLASS.items()}
ROTATIONS = (0, 90, 180, 270)
MIN_WIDTH = 10
MAX_TILT = 45

# 只認每一項都長得像屬性的大括號，值只允許英數與 % + - .，引號或分號到不了輸出
_SUFFIX_RE = re.compile(r"\{([^{}\n]{1,200})\}")
_ITEM_RE = re.compile(r"(?:\.[a-z][a-z0-9-]*|[a-z]+=[A-Za-z0-9%+.-]+)")
_WIDTH_RE = re.compile(r"(\d{1,3})%")
_ROTATE_RE = re.compile(r"\d{1,3}")
_TILT_RE = re.compile(r"[+-]?\d{1,2}")


def _empty() -> dict:
    return {"wrap": "", "width": 0, "rotate": 0, "tilt": 0}


def _apply_item(layout: dict, item: str) -> None:
    if item.startswith("."):
        wrap = _CLASS_WRAP.get(item[1:])
        if wrap:
            layout["wrap"] = wrap
        return
    key, value = item.split("=", 1)
    if key == "width" and (m := _WIDTH_RE.fullmatch(value)):
        if MIN_WIDTH <= int(m.group(1)) <= 100:
            layout["width"] = int(m.group(1))
    elif key == "rotate" and _ROTATE_RE.fullmatch(value):
        if int(value) in ROTATIONS:
            layout["rotate"] = int(value)
    elif key == "tilt" and _TILT_RE.fullmatch(value):
        if abs(int(value)) <= MAX_TILT:
            layout["tilt"] = int(value)


def split_layout_suffix(text: str) -> tuple[dict, str] | None:
    """文字開頭是排版屬性時回傳 ``(layout, 剩下的文字)``，否則回傳 None。"""
    m = _SUFFIX_RE.match(text)
    if not m:
        return None
    items = m.group(1).split()
    if not items or not all(_ITEM_RE.fullmatch(item) for item in items):
        return None
    layout = _empty()
    for item in items:
        _apply_item(layout, item)
    return layout, text[m.end():]


def is_empty_layout(layout: dict) -> bool:
    return not any(layout.values())


def layout_class(layout: dict) -> str:
    classes = ["jw-img"]
    if layout["wrap"]:
        classes.append(f"jw-img--{WRAP_CLASS[layout['wrap']]}")
    if layout["rotate"]:
        classes.append(f"jw-img--r{layout['rotate']}")
    return " ".join(classes)


def layout_style(layout: dict) -> str:
    props = []
    if layout["width"]:
        props.append(f"--jw-img-width:{layout['width']}%")
    if layout["tilt"]:
        props.append(f"--jw-img-tilt:{layout['tilt']}deg")
    return ";".join(props)


def image_layout_rule(state: StateCore) -> None:
    """Core rule（接在 ``text_join`` 後面）：把圖片後面的 ``{...}`` 搬進圖片 token 的 meta。"""
    for block in state.tokens:
        if block.type != "inline" or not block.children:
            continue
        kids = block.children
        for image, text in zip(kids, kids[1:]):
            if image.type != "image" or text.type != "text":
                continue
            split = split_layout_suffix(text.content)
            if split:
                image.meta = {**image.meta, "layout": split[0]}
                text.content = split[1]


def wrap_image_html(img_html: str, layout: dict | None) -> str:
    if not layout or is_empty_layout(layout):
        return img_html
    style = layout_style(layout)
    style_attr = f' style="{style}"' if style else ""
    return (
        f'<span class="{layout_class(layout)}"{style_attr}>'
        f'<span class="jw-img-box">{img_html}</span></span>'
    )
