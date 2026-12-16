"""站上目前的頁面，換算成工作區用的 slug 關係。"""
from dataclasses import dataclass

from justwiki_cli.api import Api
from justwiki_cli.page_file import PageFile
from justwiki_cli.workspace import Base, WorkspaceError, content_hash


@dataclass(frozen=True)
class RemotePage:
    id: int
    slug: str
    title: str
    content: str
    # 父頁讀不到時是 None，和頂層頁一樣
    parent: str | None
    version: int
    order: int
    public: bool
    published: str | None
    tags: tuple[str, ...]

    def to_file(self) -> PageFile:
        return PageFile(self.title, self.parent, self.content, self.order, self.public, self.published, self.tags)

    def to_base(self) -> Base:
        return Base(self.version, self.title, self.parent, content_hash(self.content), self.published, self.tags)

    def changed_since(self, base: Base) -> bool:
        return (self.version, self.parent, self.published, sorted(self.tags)) != (
            base.version, base.parent, base.published, sorted(base.tags)
        )


@dataclass(frozen=True)
class Snapshot:
    # token 擁有者讀得到的全部頁面；搬移時新的父頁可能在子樹外
    pages: dict[str, RemotePage]
    # 工作區涵蓋的頁面
    scoped: dict[str, RemotePage]


async def fetch_snapshot(api: Api, subtree: str | None) -> Snapshot:
    rows = await api.list_pages()
    slug_by_id = {row["id"]: row["slug"] for row in rows}
    pages = {
        row["slug"]: RemotePage(
            id=row["id"],
            slug=row["slug"],
            title=row["title"],
            content=row["content_md"],
            parent=slug_by_id.get(row["parent_id"]),
            version=row["version"],
            order=row["sort_order"],
            public=bool(row["is_public"]),
            published=row["published_at"],
            tags=tuple(sorted(row["tags"])),
        )
        for row in rows
    }
    return Snapshot(pages, _subtree(pages, subtree) if subtree else pages)


def _subtree(pages: dict[str, RemotePage], root: str) -> dict[str, RemotePage]:
    if root not in pages:
        raise WorkspaceError(f"subtree root {root} is deleted or no longer readable")
    children: dict[str, list[str]] = {}
    for page in pages.values():
        if page.parent is not None:
            children.setdefault(page.parent, []).append(page.slug)
    scoped: dict[str, RemotePage] = {}
    pending = [root]
    while pending:
        slug = pending.pop()
        if slug in scoped:
            continue
        scoped[slug] = pages[slug]
        pending.extend(children.get(slug, []))
    return scoped
