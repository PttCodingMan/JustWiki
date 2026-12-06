"""同步目標匯出的內容：範圍內的頁面寫成 jw 的頁面檔，加上它們引用的 media 與 diagram。

格式見 docs/sync-format.md 的「Exported repositories」。頁面檔格式只有一份，在
justwiki_cli.page_file，jw 和鏡像站讀的是同一種檔案。
"""
import json
from dataclasses import dataclass
from pathlib import Path

from justwiki_cli.page_file import PageFile, render

from app.config import settings
from app.services.diagram_ref import DRAWIO_ID_RE, extract_diagram_ids

FORMAT = 1
MANIFEST = "justwiki-sync.json"
# 頁面內容要逐 byte 保留，Windows checkout 的換行轉換會改到內容
GITATTRIBUTES = "* -text\n"


class ScopeMissing(Exception):
    pass


@dataclass(frozen=True)
class Selection:
    exported: list[dict]
    skipped: list[dict]


@dataclass(frozen=True)
class ExportData:
    manifest: str
    pages: dict[str, str]
    diagrams: dict[str, str]
    media: list[str]


def scope_label(kind: str, slug: str | None) -> str:
    return f"subtree:{slug}" if kind == "subtree" else "public"


async def select_pages(db, kind: str, slug: str | None) -> Selection:
    """範圍內的頁面，分成要匯出的和因為有自己的權限而跳過的。"""
    rows = [
        dict(r)
        for r in await db.execute_fetchall(
            "SELECT id, slug, title, parent_id, is_public FROM pages WHERE deleted_at IS NULL"
        )
    ]
    by_id = {r["id"]: r for r in rows}
    anchors = {r["page_id"] for r in await db.execute_fetchall("SELECT DISTINCT page_id FROM page_acl")}

    def restricted(page: dict) -> bool:
        # 權限會往下繼承：自己或任何祖先設了 ACL 就不能匯出
        seen = set()
        while page is not None and page["id"] not in seen:
            if page["id"] in anchors:
                return True
            seen.add(page["id"])
            page = by_id.get(page["parent_id"])
        return False

    if kind == "subtree":
        root = next((r for r in rows if r["slug"] == slug), None)
        if root is None:
            raise ScopeMissing(f"the page {slug} at the top of this target is deleted")
        children: dict[int, list[dict]] = {}
        for r in rows:
            children.setdefault(r["parent_id"], []).append(r)
        in_scope, pending = {}, [root]
        while pending:
            page = pending.pop()
            if page["id"] not in in_scope:
                in_scope[page["id"]] = page
                pending.extend(children.get(page["id"], []))
        candidates = list(in_scope.values())
    else:
        candidates = [r for r in rows if r["is_public"]]

    exported = sorted((p for p in candidates if not restricted(p)), key=lambda p: p["slug"])
    skipped = sorted(
        ({"slug": p["slug"], "title": p["title"]} for p in candidates if restricted(p)),
        key=lambda p: (p["title"], p["slug"]),
    )
    return Selection(exported, skipped)


async def collect(db, kind: str, slug: str | None) -> ExportData:
    selection = await select_pages(db, kind, slug)
    ids = json.dumps([p["id"] for p in selection.exported])
    pages = await db.execute_fetchall(
        "SELECT id, slug, title, content_md, parent_id, sort_order, is_public FROM pages "
        "WHERE id IN (SELECT value FROM json_each(?))",
        (ids,),
    )
    slug_of = {p["id"]: p["slug"] for p in pages}

    diagram_ids = set()
    for page in pages:
        diagram_ids |= extract_diagram_ids(page["content_md"])
    diagrams = await db.execute_fetchall(
        "SELECT id, sync_key, xml_data FROM diagrams WHERE id IN (SELECT value FROM json_each(?))",
        (json.dumps(sorted(diagram_ids)),),
    )
    diagrams = [d for d in diagrams if d["sync_key"]]
    key_of = {d["id"]: d["sync_key"] for d in diagrams}

    def rewrite_diagrams(content: str) -> str:
        return DRAWIO_ID_RE.sub(
            lambda m: f"::drawio[{key_of[int(m[1])]}]" if int(m[1]) in key_of else m[0], content
        )

    media = await db.execute_fetchall(
        "SELECT DISTINCT m.filename FROM media_references r JOIN media m ON m.id = r.media_id "
        "WHERE r.page_id IN (SELECT value FROM json_each(?))",
        (ids,),
    )
    manifest = json.dumps({"format": FORMAT, "scope": scope_label(kind, slug)}, indent=2, sort_keys=True) + "\n"
    return ExportData(
        manifest=manifest,
        pages={
            p["slug"]: render(PageFile(
                title=p["title"],
                # 父頁不在匯出範圍內就不寫，鏡像站上它是頂層頁
                parent=slug_of.get(p["parent_id"]),
                content=rewrite_diagrams(p["content_md"]),
                order=p["sort_order"],
                public=bool(p["is_public"]),
            ))
            for p in pages
        },
        diagrams={d["sync_key"]: d["xml_data"] for d in diagrams},
        media=sorted(m["filename"] for m in media),
    )


def stage(data: ExportData, folder: Path) -> list[tuple[str, Path]]:
    """把內容寫進 `folder`，回傳每個檔案的 (repo 裡的路徑, 磁碟上的檔案)；media 直接用原檔。"""
    (folder / "diagrams").mkdir(parents=True)
    files = {MANIFEST: data.manifest, ".gitattributes": GITATTRIBUTES}
    files.update({f"{slug}.md": text for slug, text in data.pages.items()})
    files.update({f"diagrams/{key}.drawio": xml for key, xml in data.diagrams.items()})
    entries = []
    for repo_path, text in files.items():
        path = folder / repo_path
        path.write_text(text, encoding="utf-8")
        entries.append((repo_path, path))
    media_dir = Path(settings.MEDIA_DIR)
    for name in data.media:
        path = media_dir / name
        if path.is_file():
            entries.append((f"media/{name}", path))
    return entries
