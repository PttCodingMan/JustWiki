"""工作區：一頁一個 <slug>.md，加上記錄上次同步基準的 .jw/state.json。

基準跟著 commit 進 repo，PR 合併後在 CI 上執行 jw push 也拿得到。
"""
import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

from justwiki_cli.page_file import PageFile, parse

STATE_PATH = Path(".jw") / "state.json"
STATE_FORMAT = 2
CONFLICT_MARKERS = ("<<<<<<< ", ">>>>>>> ")
SLUG_PATTERN = re.compile(r"[A-Za-z0-9]+")


class WorkspaceError(Exception):
    pass


@dataclass(frozen=True)
class Base:
    """上次和站上一致時的頁面；parent、發布日期和標籤不會讓 version 增加，所以要另外記。"""

    version: int
    title: str
    parent: str | None
    sha256: str
    published: str | None = None
    tags: tuple[str, ...] = ()


@dataclass
class State:
    subtree: str | None
    pages: dict[str, Base] = field(default_factory=dict)


def content_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def find_root(start: Path) -> Path | None:
    for directory in (start, *start.parents):
        if (directory / STATE_PATH).is_file():
            return directory
    return None


def load_state(root: Path) -> State:
    data = json.loads((root / STATE_PATH).read_text(encoding="utf-8"))
    # 格式 1 還沒有發布日期和標籤：當成沒有，下次 pull 會把站上的帶下來，存檔時寫成格式 2
    if data.get("format") not in (1, STATE_FORMAT):
        raise WorkspaceError(f"{STATE_PATH} has format {data.get('format')}, this jw reads {STATE_FORMAT}")
    return State(
        subtree=data["subtree"],
        pages={
            slug: Base(**{**base, "tags": tuple(base.get("tags", ()))})
            for slug, base in data["pages"].items()
        },
    )


def save_state(root: Path, state: State) -> None:
    data = {
        "format": STATE_FORMAT,
        "subtree": state.subtree,
        "pages": {slug: asdict(state.pages[slug]) for slug in sorted(state.pages)},
    }
    path = root / STATE_PATH
    path.parent.mkdir(exist_ok=True)
    # 鍵排序、固定縮排：同樣的狀態每次寫出的 bytes 相同，PR 裡才不會有沒意義的 diff
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def page_path(root: Path, slug: str) -> Path:
    # slug 來自伺服器回應或 state.json，可能是惡意值（../、絕對路徑）；
    # 所有頁面檔路徑都從這裡產生，所以在這裡擋掉才不會寫出或刪除工作區外的檔案
    if not SLUG_PATTERN.fullmatch(slug):
        raise WorkspaceError(f"invalid page slug {slug!r}: only letters and digits are allowed")
    return root / f"{slug}.md"


def read_page(path: Path) -> PageFile:
    return parse(path.read_text(encoding="utf-8"))


def page_files(root: Path) -> list[Path]:
    return sorted(root.glob("*.md"))


def is_changed(page: PageFile, base: Base) -> bool:
    return (page.title, page.parent, content_hash(page.content), page.published, sorted(page.tags)) != (
        base.title, base.parent, base.sha256, base.published, sorted(base.tags)
    )


def has_conflict_markers(page: PageFile) -> bool:
    return any(line.startswith(CONFLICT_MARKERS) for line in page.content.split("\n"))
