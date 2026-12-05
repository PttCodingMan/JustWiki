"""pull 的三方合併：內文交給 git merge-file，title / parent 逐欄位合併。"""
import json
import subprocess
import tempfile
from pathlib import Path
from typing import TypeVar

T = TypeVar("T")

LOCAL_LABEL = "local"
SERVER_LABEL = "server"


class MergeError(Exception):
    pass


def merge_field(local: T, base: T, server: T) -> tuple[T, bool]:
    """回傳 (合併結果, 是否衝突)；衝突時先保留本機的值。"""
    if local == base or local == server:
        return server, False
    if server == base:
        return local, False
    return local, True


def merge_content(local: str, base: str, server: str) -> tuple[str, bool]:
    """回傳 (合併結果, 是否有衝突標記)。"""
    with tempfile.TemporaryDirectory() as tmp:
        paths = []
        for name, text in (("local", local), ("base", base), ("server", server)):
            path = Path(tmp) / name
            path.write_text(text, encoding="utf-8")
            paths.append(str(path))
        try:
            result = subprocess.run(
                ["git", "merge-file", "-p", "-L", LOCAL_LABEL, "-L", "base", "-L", SERVER_LABEL, *paths],
                capture_output=True,
            )
        except FileNotFoundError as e:
            raise MergeError("jw pull needs git to merge edits made on both sides") from e
    # merge-file 的結束碼是衝突數，負值（shell 看到的 >127）才是錯誤
    if result.returncode < 0 or result.returncode > 127:
        raise MergeError(result.stderr.decode("utf-8", "replace"))
    return result.stdout.decode("utf-8"), result.returncode != 0


def field_conflict_block(name: str, local: str | None, server: str | None) -> str:
    """title / parent 兩邊都改時，在內文開頭放一段衝突標記讓人選。"""

    def line(value: str | None) -> str:
        if name == "title":
            return f"{name}: {json.dumps(value, ensure_ascii=False)}"
        return f"{name}: {value or ''}"

    return f"<<<<<<< {LOCAL_LABEL}\n{line(local)}\n=======\n{line(server)}\n>>>>>>> {SERVER_LABEL}\n"
