"""一頁一檔的格式：front matter 之後是原樣的 content_md（規格見 docs/sync-format.md）。"""
import json
from dataclasses import dataclass

DELIMITER = "---"


class FormatError(ValueError):
    pass


@dataclass(frozen=True)
class PageFile:
    title: str
    parent: str | None
    content: str
    # 只從站上帶下來給人看，push 不會送出；手寫的新檔沒有這兩欄
    order: int | None = None
    public: bool | None = None


def render(page: PageFile) -> str:
    lines = [f"title: {json.dumps(page.title, ensure_ascii=False)}"]
    if page.parent is not None:
        lines.append(f"parent: {page.parent}")
    if page.order is not None:
        lines.append(f"order: {page.order}")
    if page.public is not None:
        lines.append(f"public: {'true' if page.public else 'false'}")
    return f"{DELIMITER}\n" + "\n".join(lines) + f"\n{DELIMITER}\n\n" + page.content


def parse(text: str) -> PageFile:
    # Windows 編輯器或 git autocrlf 會改成 CRLF；統一回 LF 才不會被當成整頁都改了
    text = text.replace("\r\n", "\n")
    if not text.startswith(DELIMITER + "\n"):
        raise FormatError("file must start with a '---' front matter block")
    header, sep, body = text[len(DELIMITER) + 1:].partition(f"\n{DELIMITER}\n")
    if not sep:
        if header.endswith(f"\n{DELIMITER}"):
            header, body = header[: -len(DELIMITER) - 1], ""
        else:
            raise FormatError("front matter is not closed with '---'")
    fields = _parse_fields(header)
    if "title" not in fields:
        raise FormatError("front matter needs a title")
    return PageFile(
        title=_parse_title(fields["title"]),
        parent=_parse_parent(fields.get("parent")),
        content=body.removeprefix("\n"),
        order=_parse_order(fields.get("order")),
        public=_parse_public(fields.get("public")),
    )


def _parse_fields(header: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in header.split("\n"):
        if not line.strip():
            continue
        key, colon, value = line.partition(":")
        key = key.strip()
        if not colon:
            raise FormatError(f"front matter line is not 'key: value': {line!r}")
        if key not in ("title", "parent", "order", "public"):
            raise FormatError(f"unknown front matter key: {key}")
        if key in fields:
            raise FormatError(f"front matter key appears twice: {key}")
        fields[key] = value.strip()
    return fields


def _parse_title(value: str) -> str:
    if value.startswith('"'):
        try:
            title = json.loads(value)
        except json.JSONDecodeError as e:
            raise FormatError(f"title is not a valid quoted string: {value}") from e
    else:
        title = value
    if not isinstance(title, str) or not title.strip():
        raise FormatError("title must not be empty")
    return title


def _parse_parent(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    if not (value.isascii() and value.isalnum()):
        raise FormatError(f"parent must be a page slug: {value}")
    return value


def _parse_order(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except ValueError as e:
        raise FormatError(f"order must be an integer: {value}") from e


def _parse_public(value: str | None) -> bool | None:
    if value is None:
        return None
    if value not in ("true", "false"):
        raise FormatError(f"public must be true or false: {value}")
    return value == "true"
