"""push 前把內文裡指向本機檔案的圖片上傳，連結改成 /api/media/<filename>。"""
import re
from pathlib import Path

from justwiki_cli.api import Api

IMAGE = re.compile(r'(!\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))')


class MediaError(Exception):
    pass


def _is_local(target: str) -> bool:
    return not (target.startswith(("/", "#", "data:")) or "://" in target)


async def upload_local_images(api: Api, root: Path, content: str, uploaded: dict[Path, str]) -> str:
    """`uploaded` 讓同一次 push 裡重複引用的圖片只上傳一次。"""
    replacements: dict[str, str] = {}
    for target in {m[2] for m in IMAGE.finditer(content) if _is_local(m[2])}:
        path = (root / target).resolve()
        # PR 流程下內文可能來自別人，不能讓它把工作區外的檔案傳上站
        if not path.is_relative_to(root.resolve()):
            raise MediaError(f"image outside the workspace: {target}")
        if not path.is_file():
            raise MediaError(f"image not found: {target}")
        if path not in uploaded:
            uploaded[path] = await api.upload_media(path)
        replacements[target] = f"/api/media/{uploaded[path]}"
    if not replacements:
        return content
    return IMAGE.sub(lambda m: m[1] + replacements.get(m[2], m[2]) + m[3], content)
