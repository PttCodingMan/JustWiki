"""jw 的各個指令。比對一律以 .jw/state.json 裡的基準為準：本機和基準比，站上也和基準比。"""
import difflib
import json
import webbrowser
from dataclasses import replace
from pathlib import Path
from typing import TextIO

from justwiki_cli.api import Api, ApiError, VersionConflict
from justwiki_cli.media import MediaError, upload_local_images
from justwiki_cli.merge import field_conflict_block, merge_content, merge_field
from justwiki_cli.page_file import FormatError, PageFile, render
from justwiki_cli.remote import RemotePage, Snapshot, fetch_snapshot
from justwiki_cli.workspace import (
    Base,
    State,
    content_hash,
    has_conflict_markers,
    is_changed,
    load_state,
    page_files,
    page_path,
    read_page,
    save_state,
)


class Report:
    def __init__(self, out: TextIO):
        self.out = out
        self.failed = False

    def info(self, message: str) -> None:
        print(message, file=self.out)

    def problem(self, message: str) -> None:
        self.failed = True
        print(message, file=self.out)

    @property
    def exit_code(self) -> int:
        return 1 if self.failed else 0


def write_page(root: Path, slug: str, page: PageFile) -> None:
    page_path(root, slug).write_text(render(page), encoding="utf-8")


async def base_content(api: Api, slug: str, base: Base, remote: RemotePage | None) -> str | None:
    """上次同步時的內文；站上找不到或對不上 hash（例如被 migration 改過）就回 None。"""
    if remote is not None and remote.version == base.version:
        content = remote.content
    else:
        version = await api.get_version(slug, base.version)
        if version is None:
            return None
        content = version["content_md"]
    return content if content_hash(content) == base.sha256 else None


# ── clone ──


async def clone(api: Api, target: Path, subtree: str | None, report: Report) -> None:
    snapshot = await fetch_snapshot(api, subtree)
    target.mkdir(parents=True, exist_ok=True)
    state = State(subtree)
    for slug, page in snapshot.scoped.items():
        write_page(target, slug, page.to_file())
        state.pages[slug] = page.to_base()
    save_state(target, state)
    report.info(f"cloned {len(snapshot.scoped)} pages into {target}")


# ── status ──


async def status(api: Api, root: Path, report: Report) -> None:
    state = load_state(root)
    snapshot = await fetch_snapshot(api, state.subtree)
    rows: list[tuple[str, str]] = []
    for slug in sorted(set(state.pages) | set(snapshot.scoped)):
        path = page_path(root, slug)
        label = _status_label(path, state.pages.get(slug), snapshot.scoped.get(slug))
        if label:
            rows.append((label, path.name))
    for path in page_files(root):
        if path.stem not in state.pages and path.stem not in snapshot.scoped:
            rows.append(("new", path.name))
    if not rows:
        report.info("nothing to sync")
    for label, name in rows:
        report.info(f"{label:<40} {name}")


def _status_label(path: Path, base: Base | None, remote: RemotePage | None) -> str:
    if base is None:
        return "conflict: new on server, file exists" if path.exists() else "new on server"
    labels = []
    if not path.exists():
        labels.append("deleted locally")
    else:
        try:
            local = read_page(path)
        except FormatError as e:
            labels.append(f"unreadable: {e}")
        else:
            if has_conflict_markers(local):
                labels.append("conflict markers")
            elif is_changed(local, base):
                labels.append("modified locally")
    if remote is None:
        labels.append("deleted on server")
    elif remote.changed_since(base):
        labels.append("modified on server")
    return ", ".join(labels)


# ── diff ──


async def diff(api: Api, root: Path, names: list[str], report: Report) -> None:
    state = load_state(root)
    snapshot = await fetch_snapshot(api, state.subtree)
    if names:
        slugs = [Path(name).stem for name in names]
    else:
        slugs = sorted(set(state.pages) | {p.stem for p in page_files(root)})
    for slug in slugs:
        path = page_path(root, slug)
        local = _comparable(read_page(path)) if path.exists() else ""
        base = state.pages.get(slug)
        if base is None:
            synced = ""
        else:
            content = await base_content(api, slug, base, snapshot.scoped.get(slug))
            if content is None:
                report.problem(f"{path.name}: the last synced version is no longer on the server")
                continue
            synced = _comparable(PageFile(base.title, base.parent, content, published=base.published, tags=base.tags))
        report.out.writelines(
            difflib.unified_diff(
                synced.splitlines(keepends=True),
                local.splitlines(keepends=True),
                fromfile=f"{path.name} (last sync)",
                tofile=path.name,
            )
        )


def _comparable(page: PageFile) -> str:
    """只比 push 會送出的欄位。"""
    text = render(PageFile(page.title, page.parent, page.content, published=page.published, tags=tuple(sorted(page.tags))))
    return text if text.endswith("\n") else text + "\n"


# ── pull ──


async def pull(api: Api, root: Path, report: Report) -> None:
    state = load_state(root)
    snapshot = await fetch_snapshot(api, state.subtree)
    try:
        for slug in sorted(set(state.pages) | set(snapshot.scoped)):
            await _pull_page(api, root, state, slug, snapshot.scoped.get(slug), report)
    finally:
        save_state(root, state)


async def _pull_page(api: Api, root: Path, state: State, slug: str, remote: RemotePage | None, report: Report) -> None:
    base = state.pages.get(slug)
    path = page_path(root, slug)
    if base is None:
        if path.exists():
            report.problem(f"{path.name}: a new page on the server has the same name as this file; rename the file")
            return
        write_page(root, slug, remote.to_file())
        state.pages[slug] = remote.to_base()
        report.info(f"added {path.name}")
        return

    local = None
    if path.exists():
        try:
            local = read_page(path)
        except FormatError as e:
            report.problem(f"{path.name}: {e}")
            return

    if remote is None:
        if local is not None and is_changed(local, base):
            report.problem(
                f"conflict: {path.name} was deleted on the server but changed locally; "
                "rename the file to push it as a new page, or delete it"
            )
            return
        path.unlink(missing_ok=True)
        del state.pages[slug]
        report.info(f"removed {path.name} (deleted on the server or moved out of this workspace)")
        return

    if local is None:
        if remote.changed_since(base):
            write_page(root, slug, remote.to_file())
            state.pages[slug] = remote.to_base()
            report.info(f"restored {path.name} (changed on the server)")
        return

    if not remote.changed_since(base):
        # public / order 改了不會讓 version 增加，這裡另外補上
        if (local.order, local.public) != (remote.order, remote.public):
            write_page(root, slug, replace(local, order=remote.order, public=remote.public))
        return

    if not is_changed(local, base):
        write_page(root, slug, remote.to_file())
        state.pages[slug] = remote.to_base()
        report.info(f"updated {path.name}")
        return

    if has_conflict_markers(local):
        report.problem(f"{path.name}: resolve the conflict markers before pulling again")
        return

    merged, conflicted = await _merge(api, slug, base, local, remote)
    write_page(root, slug, merged)
    state.pages[slug] = remote.to_base()
    if conflicted:
        report.problem(f"conflict: {path.name} was changed on both sides; resolve the markers, then jw push")
    else:
        report.info(f"merged {path.name}")


async def _merge(api: Api, slug: str, base: Base, local: PageFile, remote: RemotePage) -> tuple[PageFile, bool]:
    title, title_conflict = merge_field(local.title, base.title, remote.title)
    parent, parent_conflict = merge_field(local.parent, base.parent, remote.parent)
    published, published_conflict = merge_field(local.published, base.published, remote.published)
    tags, tags_conflict = merge_field(tuple(sorted(local.tags)), tuple(sorted(base.tags)), tuple(sorted(remote.tags)))
    if content_hash(local.content) == base.sha256:
        content, content_conflict = remote.content, False
    elif local.content == remote.content or content_hash(remote.content) == base.sha256:
        content, content_conflict = local.content, False
    else:
        synced = await base_content(api, slug, base, remote)
        # 找不到基準時兩邊整段都標成衝突，交給人決定
        content, content_conflict = merge_content(local.content, synced or "", remote.content)
    markers = ""
    if title_conflict:
        markers += field_conflict_block("title", local.title, remote.title)
    if parent_conflict:
        markers += field_conflict_block("parent", local.parent, remote.parent)
    if published_conflict:
        markers += field_conflict_block("published", local.published, remote.published)
    if tags_conflict:
        markers += field_conflict_block("tags", json.dumps(list(local.tags), ensure_ascii=False), json.dumps(list(remote.tags), ensure_ascii=False))
    merged = PageFile(title, parent, markers + content, remote.order, remote.public, published, tags)
    conflicted = title_conflict or parent_conflict or published_conflict or tags_conflict or content_conflict
    return merged, conflicted


# ── push ──


async def push(api: Api, root: Path, allow_delete: bool, report: Report) -> None:
    state = load_state(root)
    snapshot = await fetch_snapshot(api, state.subtree)
    uploaded: dict[Path, str] = {}
    try:
        for path in page_files(root):
            if path.stem not in state.pages:
                await _push_new_file(api, root, state, snapshot, path, uploaded, report)
        deleted = []
        for slug, base in sorted(state.pages.items()):
            path = page_path(root, slug)
            remote = snapshot.scoped.get(slug)
            if path.exists():
                await _push_page(api, root, state, snapshot, slug, base, uploaded, report)
            elif remote is None:
                del state.pages[slug]
            else:
                deleted.append(slug)
        await _push_deletions(api, state, snapshot, deleted, allow_delete, report)
    finally:
        save_state(root, state)


async def _push_new_file(
    api: Api, root: Path, state: State, snapshot: Snapshot, path: Path, uploaded: dict[Path, str], report: Report
) -> None:
    try:
        page = read_page(path)
    except FormatError as e:
        report.problem(f"{path.name}: {e}")
        return
    if has_conflict_markers(page):
        report.problem(f"{path.name}: resolve the conflict markers before pushing")
        return
    if page.parent is None and state.subtree is not None:
        report.problem(f"{path.name}: new pages in this workspace need a parent inside it")
        return
    if page.parent is not None and page.parent not in snapshot.pages:
        report.problem(f"{path.name}: parent {page.parent} does not exist or is not readable")
        return
    try:
        content = await upload_local_images(api, root, page.content, uploaded)
        created = await api.create_page(
            page.title, content, snapshot.pages[page.parent].id if page.parent else None
        )
        slug = created["slug"]
        if page.published is not None:
            created = await api.update_page(slug, {"published_at": page.published})
        if page.tags:
            await api.set_tags(slug, (), page.tags)
        tags = await api.get_tags(slug)
    except (MediaError, ApiError) as e:
        report.problem(f"{path.name}: {e}")
        return
    write_page(
        root,
        slug,
        PageFile(
            created["title"], page.parent, created["content_md"], created["sort_order"], bool(created["is_public"]),
            created["published_at"], tags,
        ),
    )
    path.unlink()
    state.pages[slug] = Base(
        created["version"], created["title"], page.parent, content_hash(created["content_md"]),
        created["published_at"], tags,
    )
    report.info(f"created {slug}.md from {path.name}")


async def _push_page(
    api: Api,
    root: Path,
    state: State,
    snapshot: Snapshot,
    slug: str,
    base: Base,
    uploaded: dict[Path, str],
    report: Report,
) -> None:
    path = page_path(root, slug)
    try:
        page = read_page(path)
    except FormatError as e:
        report.problem(f"{path.name}: {e}")
        return
    remote = snapshot.scoped.get(slug)
    if remote is not None:
        read_only = [
            name
            for name, local_value, server_value in (("public", page.public, remote.public), ("order", page.order, remote.order))
            if local_value is not None and local_value != server_value
        ]
        if read_only:
            report.info(f"{path.name}: {' and '.join(read_only)} can only be changed on the web; left as is")
    if not is_changed(page, base):
        return
    if has_conflict_markers(page):
        report.problem(f"{path.name}: resolve the conflict markers before pushing")
        return
    if remote is None:
        report.problem(f"{path.name}: the page was deleted on the server or moved out of this workspace; run jw pull")
        return
    if remote.changed_since(base):
        report.problem(f"conflict: {path.name} changed on the server since the last sync; run jw pull")
        return

    body: dict = {"base_version": base.version}
    if page.parent != base.parent:
        if page.parent is not None and page.parent not in snapshot.pages:
            report.problem(f"{path.name}: parent {page.parent} does not exist or is not readable")
            return
        body["parent_id"] = snapshot.pages[page.parent].id if page.parent else None
    try:
        content = await upload_local_images(api, root, page.content, uploaded)
    except (MediaError, ApiError) as e:
        report.problem(f"{path.name}: {e}")
        return
    if content != page.content:
        page = replace(page, content=content)
        write_page(root, slug, page)
    if page.title != base.title:
        body["title"] = page.title
    if content_hash(page.content) != base.sha256:
        body["content_md"] = page.content
    if page.published != base.published:
        body["published_at"] = page.published
    try:
        updated = await api.update_page(slug, body)
        tags = base.tags
        if sorted(page.tags) != sorted(base.tags):
            await api.set_tags(slug, base.tags, page.tags)
            tags = await api.get_tags(slug)
    except VersionConflict:
        report.problem(f"conflict: {path.name} changed on the server since the last sync; run jw pull")
        return
    except ApiError as e:
        report.problem(f"{path.name}: {e}")
        return
    # 站上會把日期換成自己的寫法；檔案跟著改，下次才不會又被當成改過
    if updated["published_at"] != page.published:
        write_page(root, slug, replace(page, published=updated["published_at"]))
    state.pages[slug] = Base(
        updated["version"], updated["title"], page.parent, content_hash(updated["content_md"]),
        updated["published_at"], tags,
    )
    report.info(f"updated {path.name}")


async def _push_deletions(
    api: Api, state: State, snapshot: Snapshot, deleted: list[str], allow_delete: bool, report: Report
) -> None:
    if not deleted:
        return
    if not allow_delete:
        names = ", ".join(f"{slug}.md" for slug in deleted)
        report.info(f"deleted locally but kept on the server: {names}; push --allow-delete to delete them")
        return

    to_delete = set()
    for slug in deleted:
        if snapshot.scoped[slug].changed_since(state.pages[slug]):
            report.problem(f"conflict: {slug}.md changed on the server since the last sync; run jw pull")
        else:
            to_delete.add(slug)
    # 伺服器刪頁會連子頁一起進垃圾桶，所以子頁還在的頁不刪
    while blocked := {
        slug
        for slug in to_delete
        if any(page.parent == slug and page.slug not in to_delete for page in snapshot.pages.values())
    }:
        for slug in blocked:
            report.problem(f"{slug}.md: has subpages that still exist; delete or move them first")
        to_delete -= blocked

    def top_of(slug: str) -> str:
        while snapshot.pages[slug].parent in to_delete:
            slug = snapshot.pages[slug].parent
        return slug

    removed = set()
    for slug in sorted({top_of(slug) for slug in to_delete}):
        try:
            await api.delete_page(slug)
        except ApiError as e:
            report.problem(f"{slug}.md: {e}")
            continue
        removed.add(slug)
    for slug in to_delete:
        if top_of(slug) in removed:
            del state.pages[slug]
            report.info(f"deleted {slug}.md (moved to the trash on the server)")


# ── open ──


def open_page(base_url: str, root: Path, name: str, report: Report) -> None:
    slug = Path(name).stem
    if slug not in load_state(root).pages:
        report.problem(f"{name}: not on the server yet; jw push creates it")
        return
    url = f"{base_url}/page/{slug}"
    webbrowser.open(url)
    report.info(url)
