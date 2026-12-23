"""MCP endpoint at /mcp: exposes the wiki to AI agents over Streamable HTTP.

Clients authenticate with a personal API token (`Authorization: Bearer
jwk_…`); every tool runs as the token's owner, through the same ACL, query
and write services the REST API uses. Write tools also need a write-scoped
token.
"""
import base64
import binascii
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import PurePath
from datetime import datetime
from typing import Annotated

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from mcp_types import (
    BlobResourceContents,
    CallToolResult,
    EmbeddedResource,
    ImageContent,
    TextContent,
    ToolAnnotations,
)
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, Field
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import Receive, Scope, Send

from app import __version__
from app.auth import API_TOKEN_PREFIX, resolve_request_credentials
from app.database import get_db, request_db_context, write_transaction
from app.schemas import PageCreate, PageMoveRequest, PageTitle, PageUpdate
from app.services.acl import load_page_access
from app.services import (
    media_files, page_comments, page_lint, page_queries, page_redirect, page_review, page_tags, page_writes,
)
from app.services.ask_retrieval import MAX_QUESTION_LENGTH, retrieve_passages
from app.services.markdown_text import page_sections
from app.services.search import search_readable_pages, snippet_text

MCP_PATH = "/mcp"
_USER_STATE_KEY = "justwiki_mcp_user"

mcp = MCPServer(
    name="JustWiki",
    version=__version__,
    instructions=(
        "JustWiki is a team wiki of Markdown pages arranged in a tree. Pages are "
        "addressed by slug; in page content, link to another page with "
        "[[slug|display text]] (or bare [[slug]]) using its slug, not its title. Use "
        "search_pages to find pages by keyword and find_passages to find the parts of "
        "pages a question is about; read_page for full content, or get_page_outline "
        "and read_page's section for one part of a long page; and "
        "list_child_pages / get_backlinks to navigate. To change a page, read it "
        "first and pass its version as base_version to update_page or edit_page; "
        "if someone else saved in between, read it again and reapply the change. "
        "update_page's content_md replaces the entire page, so change a part you read "
        "as a section with edit_page. "
        "find_orphan_pages and find_broken_links check link health; list_tags and "
        "set_page_tags cover tags, move_page and delete_page the page tree, and the "
        "version tools history, including revert_page to restore an earlier version. "
        "list_comments, add_comment and resolve_comment cover a page's discussion; "
        "list_due_reviews and verify_page cover pages due for a periodic review. "
        "upload_media stores an image or file and returns the Markdown to embed it; "
        "read_media reads one back."
    ),
)


class PageRef(BaseModel):
    slug: str
    title: str


class PageList(BaseModel):
    pages: list[PageRef]


class SearchHit(PageRef):
    snippet: str
    updated_at: str | None
    path: list[str]


class SearchResults(BaseModel):
    results: list[SearchHit]
    total: int


class FoundPassage(PageRef):
    headings: list[str]
    anchor: str | None
    text: str


class FoundPassages(BaseModel):
    passages: list[FoundPassage]


class OutlineSection(BaseModel):
    level: int
    heading: str
    anchor: str
    chars: int


class PageOutline(PageRef):
    version: int
    sections: list[OutlineSection]


class PageContent(PageRef):
    content_md: str
    # The section content_md is limited to; null when it is the whole page.
    section: str | None
    version: int
    updated_at: str | None
    author_name: str | None
    tags: list[str]
    # 部落格底下的葉子是文章，中間的頁面是路徑；文章沒有 published_at 時以 created_at 為發布日期
    is_blog: bool
    published_at: str | None
    created_at: str | None


class BrokenLink(BaseModel):
    source_slug: str
    source_title: str
    target_slug: str


class BrokenLinks(BaseModel):
    links: list[BrokenLink]


class PageTags(BaseModel):
    slug: str
    tags: list[str]


class PageAliases(BaseModel):
    slug: str
    aliases: list[str]


class PageVersion(BaseModel):
    version: int
    title: str
    replaced_at: str | None
    replaced_by: str | None


class PageVersions(BaseModel):
    versions: list[PageVersion]
    total: int
    current_version: int


class PageVersionContent(BaseModel):
    slug: str
    version: int
    title: str
    content_md: str


class SavedPage(PageRef):
    version: int


class VersionDiff(BaseModel):
    slug: str
    from_version: int
    to_version: int
    diff: str


class TagCount(BaseModel):
    name: str
    page_count: int


class TagList(BaseModel):
    tags: list[TagCount]


class Comment(BaseModel):
    id: int
    parent_id: int | None
    author: str | None
    content: str
    quote: str | None
    created_at: str | None
    resolved: bool
    resolved_by: str | None


class CommentList(BaseModel):
    comments: list[Comment]
    total: int


class ReviewState(BaseModel):
    status: str
    days_left: int
    due_at: str
    reviewed_at: str


class DueReview(PageRef, ReviewState):
    owner: str | None


class DueReviews(BaseModel):
    pages: list[DueReview]


class UploadedMedia(BaseModel):
    filename: str
    url: str
    markdown: str


_READ_ONLY = ToolAnnotations(read_only_hint=True)


def _current_user(ctx: Context) -> dict:
    return getattr(ctx.request_context.request.state, _USER_STATE_KEY)


@asynccontextmanager
async def _tool_scope(ctx: Context) -> AsyncIterator[tuple[object, dict]]:
    # Stateless MCP requests run in the session manager's task group, not in
    # the HTTP request's task, so the request's DB binding is not visible here.
    async with request_db_context():
        try:
            yield await get_db(), _current_user(ctx)
        except HTTPException as exc:
            detail = exc.detail
            if isinstance(detail, dict) and detail.get("error") == "conflict":
                raise _conflict(detail["current_version"]) from exc
            raise ToolError(str(detail)) from exc


def _conflict(current_version: int) -> ToolError:
    return ToolError(
        "This page was modified by someone else since your base_version. "
        f"The current version is {current_version}; read the page again and retry."
    )


def _require_write_scope(user: dict) -> None:
    if user.get("token_scope") != "write":
        raise ToolError("This API token is read-only; create a token with write scope to edit pages")


def _saved(page: dict) -> SavedPage:
    return SavedPage(slug=page["slug"], title=page["title"], version=page["version"])


def _page_refs(rows: list[dict]) -> PageList:
    return PageList(pages=[PageRef(slug=r["slug"], title=r["title"]) for r in rows])


@mcp.tool(annotations=_READ_ONLY)
async def search_pages(
    query: str,
    ctx: Context,
    limit: Annotated[int, Field(ge=1, le=50)] = 10,
) -> SearchResults:
    """Full-text search over page titles and content (CJK supported). Returns
    matching pages with a short plain-text snippet around the first match and
    `path`, the titles of the readable pages above it, outermost first. Give
    keywords; for a question, use find_passages."""
    async with _tool_scope(ctx) as (db, user):
        rows, total = await search_readable_pages(db, user, query, None, 1, limit)
        paths = await page_queries.list_ancestor_titles(db, user, [r["id"] for r in rows])
    return SearchResults(
        results=[
            SearchHit(
                slug=r["slug"],
                title=r["title"],
                snippet=snippet_text(r["content_md"], query),
                updated_at=r["updated_at"],
                path=paths[r["id"]],
            )
            for r in rows
        ],
        total=total,
    )


@mcp.tool(annotations=_READ_ONLY)
async def find_passages(
    question: Annotated[str, Field(min_length=1, max_length=MAX_QUESTION_LENGTH)],
    ctx: Context,
) -> FoundPassages:
    """The parts of the wiki a question is about, matched by its wording
    (CJK supported): up to a few short passages from the pages you can read,
    empty when nothing matches. `headings` are the headings above a passage,
    outermost first. Pass its `anchor` to read_page as `section` for the whole
    section; null means the text comes before the page's first heading. `text`
    may be reflowed or cut, so read the section before using edit_page."""
    async with _tool_scope(ctx) as (db, user):
        passages = await retrieve_passages(db, user, question)
    return FoundPassages(
        passages=[
            FoundPassage(
                slug=p.slug,
                title=p.title,
                headings=list(p.headings),
                anchor=p.anchor or None,
                text=p.text,
            )
            for p in passages
        ]
    )


@mcp.tool(annotations=_READ_ONLY)
async def get_page_outline(slug: str, ctx: Context) -> PageOutline:
    """A page's headings in order, without its text. Pass a heading's `anchor`
    to read_page as `section` to read that part; `chars` is how long it is,
    subheadings included. Headings inside quotes and callouts are not listed."""
    async with _tool_scope(ctx) as (db, user):
        page = (await load_page_access(db, user, slug, "read")).page
    return PageOutline(
        slug=page["slug"],
        title=page["title"],
        version=page["version"],
        sections=[
            OutlineSection(level=s.level, heading=s.heading, anchor=s.anchor, chars=len(s.text))
            for s in page_sections(page["content_md"])
        ],
    )


def _section_text(content_md: str, anchor: str) -> str:
    sections = page_sections(content_md)
    for section in sections:
        if section.anchor == anchor:
            return section.text
    if not sections:
        raise ToolError("This page has no headings to read a section by; read it without section")
    anchors = ", ".join(s.anchor for s in sections)
    raise ToolError(f"The page has no such section. Its sections are: {anchors}")


@mcp.tool(annotations=_READ_ONLY)
async def read_page(slug: str, ctx: Context, section: str | None = None) -> PageContent:
    """Markdown content of a page, with its current version number. The whole
    page, or with `section` (an anchor from get_page_outline or find_passages)
    only that heading, its text and its subheadings. A section read is
    partial, and `section` is set in the result: change it with edit_page,
    never by sending it to update_page, which replaces the entire page."""
    async with _tool_scope(ctx) as (db, user):
        access = await load_page_access(db, user, slug, "read")
        page = await page_queries.fetch_page_detail(db, access.page["id"])
        tags = await page_tags.list_page_tags(db, access.page["id"])
    content_md = page["content_md"]
    if section is not None:
        content_md = _section_text(content_md, section)
    return PageContent(
        slug=page["slug"],
        title=page["title"],
        content_md=content_md,
        section=section,
        version=page["version"],
        updated_at=page["updated_at"],
        author_name=page["author_name"],
        tags=[t["name"] for t in tags],
        is_blog=bool(page["is_blog"]),
        published_at=page["published_at"],
        created_at=page["created_at"],
    )


@mcp.tool(annotations=_READ_ONLY)
async def list_child_pages(ctx: Context, slug: str | None = None) -> PageList:
    """Direct children of the page `slug`; omit `slug` to list the top-level
    pages of the wiki."""
    async with _tool_scope(ctx) as (db, user):
        parent_id = None
        if slug is not None:
            parent_id = (await load_page_access(db, user, slug, "read")).page["id"]
        rows = await page_queries.list_child_pages(db, user, parent_id)
    return _page_refs(rows)


@mcp.tool(annotations=_READ_ONLY)
async def get_backlinks(slug: str, ctx: Context) -> PageList:
    """Pages whose content links to the page `slug`."""
    async with _tool_scope(ctx) as (db, user):
        page_id = (await load_page_access(db, user, slug, "read")).page["id"]
        rows = await page_queries.list_backlinks(db, user, page_id)
    return _page_refs(rows)


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def create_page(
    title: PageTitle,
    ctx: Context,
    content_md: str = "",
    parent_slug: str | None = None,
    is_blog: bool = False,
    published_at: datetime | None = None,
) -> SavedPage:
    """Create a Markdown page, under the page `parent_slug` or at the top level.
    `is_blog` makes it a blog: the pages below it without subpages are its
    posts, the ones with subpages group them;
    `published_at` (ISO 8601, UTC unless it has an offset) is a post's publish
    date, which otherwise is when the page was created. Returns the new page's
    slug and version."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        parent_id = None
        if parent_slug is not None:
            parent_id = (await load_page_access(db, user, parent_slug, "read")).page["id"]
        page = await page_writes.create_page(
            db, user, PageCreate(
                title=title, content_md=content_md, parent_id=parent_id,
                is_blog=is_blog, published_at=published_at,
            )
        )
    return _saved(page)


@mcp.tool()
async def update_page(
    slug: str,
    base_version: int,
    ctx: Context,
    title: PageTitle | None = None,
    content_md: str | None = None,
) -> SavedPage:
    """Replace a page's title and/or entire Markdown content. `base_version` is
    the version you read; the update is rejected if the page changed since.
    `content_md` replaces the entire page, so never send a section there:
    everything outside it would be lost, and `base_version` does not catch
    that. For a small change to a long page, or to a section you read, use
    edit_page."""
    changes = {k: v for k, v in (("title", title), ("content_md", content_md)) if v is not None}
    if not changes:
        raise ToolError("Give title, content_md or both")
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        page = await page_writes.update_page(
            db, access, PageUpdate(base_version=base_version, **changes)
        )
    return _saved(page)


@mcp.tool()
async def set_blog(slug: str, is_blog: bool, ctx: Context) -> SavedPage:
    """Make a page a blog, or an ordinary page again. Below a blog, a page
    without subpages is a post and a page with subpages is a path grouping
    posts; the blog and its paths list their posts newest first. Needs manage
    permission on the page."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        page = await page_writes.update_page(db, access, PageUpdate(is_blog=is_blog))
    return _saved(page)


@mcp.tool()
async def set_publish_date(slug: str, published_at: datetime | None, ctx: Context) -> SavedPage:
    """Set a post's publish date (ISO 8601, UTC unless it has an offset), the
    date its blog sorts it by; null goes back to when the page was created."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        page = await page_writes.update_page(db, access, PageUpdate(published_at=published_at))
    return _saved(page)


@mcp.tool(annotations=_READ_ONLY)
async def list_page_aliases(slug: str, ctx: Context) -> PageAliases:
    """Other addresses of a page, such as /how-to-fold or an old blog's
    /2020/01/post.html, each opening the page with a redirect."""
    async with _tool_scope(ctx) as (db, user):
        access = await load_page_access(db, user, slug, "read")
        aliases = await page_redirect.list_aliases(db, access.page["id"])
    return PageAliases(slug=slug, aliases=aliases)


async def _change_alias(ctx: Context, slug: str, change) -> PageAliases:
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "manage")
        try:
            async with write_transaction(db):
                await change(db, access.page["id"])
        except page_redirect.AliasError as exc:
            raise ToolError(_ALIAS_ERRORS[exc.code]) from exc
        aliases = await page_redirect.list_aliases(db, access.page["id"])
    return PageAliases(slug=slug, aliases=aliases)


_ALIAS_ERRORS = {
    "alias_invalid": "Give a path such as /how-to-fold: no query string, anchor, spaces or empty, . or .. parts",
    "alias_reserved": "That path belongs to JustWiki itself",
    "alias_taken": "Another page already has that path",
}


@mcp.tool()
async def add_page_alias(slug: str, path: str, ctx: Context) -> PageAliases:
    """Give a page another address: `path` (such as /how-to-fold, or an old
    site's /2020/01/post.html when moving a blog here) redirects to the page.
    Paths are case-insensitive and belong to one page. Needs manage permission."""
    return await _change_alias(ctx, slug, lambda db, page_id: page_redirect.add_alias(db, page_id, path))


@mcp.tool()
async def remove_page_alias(slug: str, path: str, ctx: Context) -> PageAliases:
    """Remove one of a page's other addresses. Needs manage permission."""
    async def remove(db, page_id):
        if not await page_redirect.remove_alias(db, page_id, path):
            raise ToolError("The page has no such alias")
    return await _change_alias(ctx, slug, remove)


@mcp.tool()
async def edit_page(
    slug: str,
    base_version: int,
    old_text: Annotated[str, Field(min_length=1)],
    new_text: str,
    ctx: Context,
) -> SavedPage:
    """Replace one exact occurrence of `old_text` in a page's Markdown with
    `new_text`. `old_text` must match exactly once; include surrounding text
    to make it unique. `base_version` is the version you read; the edit is
    rejected if the page changed since."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        current = access.page
        # Checked before matching old_text: against a newer version a missing
        # match would hide the real problem, a stale read.
        if base_version != current["version"]:
            raise _conflict(current["version"])
        occurrences = current["content_md"].count(old_text)
        if occurrences == 0:
            raise ToolError("old_text was not found in the page")
        if occurrences > 1:
            raise ToolError(
                f"old_text appears {occurrences} times; include more surrounding text so it matches once"
            )
        page = await page_writes.update_page(
            db,
            access,
            PageUpdate(
                base_version=base_version,
                content_md=current["content_md"].replace(old_text, new_text, 1),
            ),
        )
    return _saved(page)


async def _readable_page_id(db, user: dict, slug: str | None) -> int | None:
    if slug is None:
        return None
    return (await load_page_access(db, user, slug, "read")).page["id"]


@mcp.tool(annotations=_READ_ONLY)
async def find_orphan_pages(ctx: Context, under: str | None = None) -> PageList:
    """Pages that no other page links to, among the pages below the page
    `under` (not counting `under` itself); omit `under` to check the whole
    wiki."""
    async with _tool_scope(ctx) as (db, user):
        rows = await page_lint.find_orphan_pages(db, user, await _readable_page_id(db, user, under))
    return _page_refs(rows)


@mcp.tool(annotations=_READ_ONLY)
async def find_broken_links(ctx: Context, under: str | None = None) -> BrokenLinks:
    """Wikilinks and /page/<slug> links whose target page does not exist or
    is in the trash, in the pages below the page `under` (not counting `under`
    itself); omit `under` to check the whole wiki."""
    async with _tool_scope(ctx) as (db, user):
        links = await page_lint.find_broken_links(db, user, await _readable_page_id(db, user, under))
    return BrokenLinks(links=[BrokenLink(**link) for link in links])


@mcp.tool()
async def set_page_tags(slug: str, tags: list[str], ctx: Context) -> PageTags:
    """Replace all of a page's tags with `tags`; an empty list removes them
    all. Returns the page's tags afterwards."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        names = await page_tags.set_page_tags(db, access.page["id"], tags)
    return PageTags(slug=slug, tags=names)


@mcp.tool()
async def move_page(
    slug: str,
    parent_slug: str | None,
    ctx: Context,
    sort_order: int | None = None,
) -> PageRef:
    """Move a page, with its subpages, under the page `parent_slug`; null
    moves it to the top level. `sort_order` sets its position among its
    siblings (lower comes first)."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        fields = {"parent_id": await _readable_page_id(db, user, parent_slug)}
        if sort_order is not None:
            fields["sort_order"] = sort_order
        await page_writes.move_page(db, access, PageMoveRequest(**fields))
    return PageRef(slug=access.page["slug"], title=access.page["title"])


@mcp.tool(annotations=_READ_ONLY)
async def list_page_versions(
    slug: str,
    ctx: Context,
    page: Annotated[int, Field(ge=1)] = 1,
    per_page: Annotated[int, Field(ge=1, le=100)] = 20,
) -> PageVersions:
    """Earlier versions of a page, newest first. Each is the page as it was
    before an edit replaced it; `replaced_by` and `replaced_at` say who made
    that edit and when. The current content is read_page's, at
    `current_version`."""
    async with _tool_scope(ctx) as (db, user):
        page_id = (await load_page_access(db, user, slug, "read")).page["id"]
        listing = await page_queries.list_page_versions(db, page_id, page, per_page)
    return PageVersions(
        versions=[
            PageVersion(
                version=v["version_num"],
                title=v["title"],
                replaced_at=v["edited_at"],
                replaced_by=v["display_name"] or v["username"],
            )
            for v in listing["versions"]
        ],
        total=listing["total"],
        current_version=listing["page_version"],
    )


@mcp.tool(annotations=_READ_ONLY)
async def read_page_version(slug: str, version: int, ctx: Context) -> PageVersionContent:
    """Title and Markdown of an earlier version from list_page_versions. To
    restore it, use revert_page."""
    async with _tool_scope(ctx) as (db, user):
        page_id = (await load_page_access(db, user, slug, "read")).page["id"]
        saved = await page_queries.fetch_page_version(db, page_id, version)
    return PageVersionContent(
        slug=slug, version=version, title=saved["title"], content_md=saved["content_md"]
    )


@mcp.tool()
async def revert_page(slug: str, version: int, base_version: int, ctx: Context) -> SavedPage:
    """Restore an earlier version from list_page_versions as the page's
    content; the replaced content is kept as a version too. `base_version` is
    the current version you read; the revert is rejected if the page changed
    since."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        page = await page_writes.revert_page(db, access, version, base_version)
    return _saved(page)


@mcp.tool(annotations=_READ_ONLY)
async def diff_page_versions(
    slug: str, from_version: int, to_version: int, ctx: Context
) -> VersionDiff:
    """Unified diff of a page's Markdown from `from_version` to `to_version`.
    Either can be an earlier version from list_page_versions or the
    current_version."""
    async with _tool_scope(ctx) as (db, user):
        access = await load_page_access(db, user, slug, "read")
        result = await page_queries.diff_page_versions(db, access.page, from_version, to_version)
    return VersionDiff(
        slug=slug, from_version=from_version, to_version=to_version, diff=result["diff"]
    )


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True))
async def delete_page(slug: str, ctx: Context) -> PageRef:
    """Move a page and all its subpages to the trash, where a person can
    restore them. Only the page's creator or an admin can delete it."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        await page_writes.delete_page(db, access)
    return PageRef(slug=access.page["slug"], title=access.page["title"])


@mcp.tool(annotations=_READ_ONLY)
async def list_tags(ctx: Context) -> TagList:
    """Every tag in use, with how many pages carry it, so a new tag can reuse
    an existing name instead of adding a variant."""
    async with _tool_scope(ctx) as (db, user):
        rows = await page_tags.list_tags(db, user)
    return TagList(tags=[TagCount(name=r["name"], page_count=r["page_count"]) for r in rows])


def _comment(row: dict) -> Comment:
    return Comment(
        id=row["id"],
        parent_id=row["parent_id"],
        author=row["display_name"] or row["username"],
        content=row["content"],
        quote=row["anchor"]["quote"] if row["anchor"] else None,
        created_at=row["created_at"],
        resolved=row["resolved_at"] is not None,
        resolved_by=row["resolved_by_name"],
    )


@mcp.tool(annotations=_READ_ONLY)
async def list_comments(
    slug: str,
    ctx: Context,
    page: Annotated[int, Field(ge=1)] = 1,
    per_page: Annotated[int, Field(ge=1, le=200)] = 50,
) -> CommentList:
    """A page's comments, oldest first. A comment with a `parent_id` is a
    reply in that thread; `quote` is the page text an inline comment is
    about. `resolved` is set on a thread's first comment."""
    async with _tool_scope(ctx) as (db, user):
        access = await load_page_access(db, user, slug, "read")
        listing = await page_comments.list_comments(db, access.page["id"], page, per_page)
    return CommentList(
        comments=[_comment(c) for c in listing["comments"]], total=listing["total"]
    )


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def add_comment(
    slug: str, content: str, ctx: Context, parent_id: int | None = None
) -> Comment:
    """Comment on a page, or reply to a thread with `parent_id` set to the
    thread's first comment. @username mentions notify that user."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        row = await page_comments.create_comment(db, access, content, parent_id)
    return _comment(row)


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def resolve_comment(
    slug: str, comment_id: int, ctx: Context, resolved: bool = True
) -> Comment:
    """Mark the thread that starts with `comment_id` resolved, or reopen it
    with `resolved` false."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        row = await page_comments.set_thread_resolved(db, access, comment_id, resolved)
    return _comment(row)


_DUE_STATUSES = ("overdue", "due_soon")


@mcp.tool(annotations=_READ_ONLY)
async def list_due_reviews(ctx: Context, mine: bool = False) -> DueReviews:
    """Pages whose periodic review is overdue or due soon, most urgent first;
    `mine` keeps only those you own. Check each page is still accurate, fix
    it if not, then call verify_page."""
    async with _tool_scope(ctx) as (db, user):
        rows = await page_review.list_reviews(db, user, mine)
    return DueReviews(pages=[
        DueReview(
            slug=r["slug"],
            title=r["title"],
            owner=r["owner_name"],
            status=r["status"],
            days_left=r["days_left"],
            due_at=r["due_at"],
            reviewed_at=r["reviewed_at"],
        )
        for r in rows
        if r["status"] in _DUE_STATUSES
    ])


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def verify_page(slug: str, ctx: Context) -> ReviewState:
    """Confirm a page with periodic review is still accurate, which starts
    its next review cycle."""
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        access = await load_page_access(db, user, slug, "write")
        review = await page_review.verify_page(db, access)
    return ReviewState(
        status=review["status"],
        days_left=review["days_left"],
        due_at=review["due_at"],
        reviewed_at=review["reviewed_at"],
    )


# A tool's arguments are written out by the model token by token, so base64
# much past this is more than an agent can produce in one call anyway.
MAX_UPLOAD_MEDIA_BYTES = 1024 * 1024
# Read results go into the model's context.
MAX_READ_MEDIA_BYTES = 5 * 1024 * 1024

_UPLOAD_MIME_BY_EXT = {ext: mime for mime, ext in media_files.MIME_EXT.items()} | {
    ".jpeg": "image/jpeg",
    ".markdown": "text/markdown",
}
_IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
_TEXT_TYPES = {"image/svg+xml", "text/plain", "text/markdown"}


def _markdown_for(original_name: str, mime: str, url: str) -> str:
    label = original_name.replace("[", "(").replace("]", ")")
    if mime in _IMAGE_TYPES or mime == "image/svg+xml":
        return f"![{label}]({url})"
    return f"[{label}]({url})"


@mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
async def upload_media(filename: str, content_base64: str, ctx: Context) -> UploadedMedia:
    """Store a file (PNG, JPEG, GIF, WebP, SVG, PDF, .txt or .md, up to 1 MB)
    and return its URL and the Markdown to put in a page. The type comes from
    `filename`'s extension and must match the content. A file nothing links
    to is visible only to you."""
    ext = PurePath(filename).suffix.lower()
    mime = _UPLOAD_MIME_BY_EXT.get(ext)
    if mime is None:
        allowed = ", ".join(sorted(_UPLOAD_MIME_BY_EXT))
        raise ToolError(f"Unsupported file type {ext or '(no extension)'}; use one of {allowed}")
    try:
        content = base64.b64decode(content_base64, validate=True)
    except binascii.Error as exc:
        raise ToolError("content_base64 is not valid base64") from exc
    if len(content) > MAX_UPLOAD_MEDIA_BYTES:
        raise ToolError(
            "File too large for MCP: the limit is 1 MB. Upload larger files in the web UI or through the REST API"
        )
    async with _tool_scope(ctx) as (db, user):
        _require_write_scope(user)
        stored = await media_files.store_upload(db, user, filename, content, mime)
    return UploadedMedia(
        filename=stored["filename"],
        url=stored["url"],
        markdown=_markdown_for(filename, mime, stored["url"]),
    )


@mcp.tool(annotations=_READ_ONLY)
async def read_media(filename: str, ctx: Context) -> CallToolResult:
    """Read a media file by its stored name, the last part of its
    /api/media/<filename> URL. Images come back as images, SVG and text files
    as text, PDFs as an embedded file."""
    async with _tool_scope(ctx) as (db, user):
        path = media_files.stored_media_path(filename)
        row = await media_files.readable_media(db, user, filename)
    size = path.stat().st_size
    if size > MAX_READ_MEDIA_BYTES:
        raise ToolError(f"{filename} is too large to read through MCP ({size} bytes, limit 5 MB)")
    data = path.read_bytes()
    mime = row["mime_type"]
    summary = TextContent(
        type="text", text=f"{row['original_name'] or filename} ({mime}, {size} bytes)"
    )
    if mime in _IMAGE_TYPES:
        body = ImageContent(type="image", data=base64.b64encode(data).decode(), mime_type=mime)
    elif mime in _TEXT_TYPES:
        body = TextContent(type="text", text=data.decode("utf-8", errors="replace"))
    else:
        body = EmbeddedResource(
            type="resource",
            resource=BlobResourceContents(
                uri=f"justwiki://media/{filename}",
                mime_type=mime,
                blob=base64.b64encode(data).decode(),
            ),
        )
    return CallToolResult(content=[summary, body])


async def _unauthorized(scope: Scope, receive: Receive, send: Send) -> None:
    response = JSONResponse(
        {"detail": "An API token is required (Authorization: Bearer jwk_…)"},
        status_code=401,
        headers={"WWW-Authenticate": "Bearer"},
    )
    await response(scope, receive, send)


async def _get_not_allowed(scope: Scope, receive: Receive, send: Send) -> None:
    response = JSONResponse({"detail": "Method Not Allowed"}, status_code=405, headers={"Allow": "POST"})
    await response(scope, receive, send)


class _MCPEndpoint:
    """ASGI app for MCP_PATH: authenticate the API token, then hand over to MCP.

    A class rather than a function so Starlette routes every HTTP method to
    it as a raw ASGI app instead of wrapping it as a GET request handler.
    """

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        request = Request(scope, receive)
        # Only API tokens: session cookies would let any page the user visits
        # in a browser drive the wiki through this endpoint.
        if not request.headers.get("Authorization", "").startswith(f"Bearer {API_TOKEN_PREFIX}"):
            await _unauthorized(scope, receive, send)
            return
        user = await resolve_request_credentials(request)
        if user is None:
            await _unauthorized(scope, receive, send)
            return
        # Stateless: nothing can ever be pushed to a GET stream, yet the SDK
        # would open one and leave the client waiting on it forever. The MCP
        # spec lets a server without such a stream answer 405.
        if request.method == "GET":
            await _get_not_allowed(scope, receive, send)
            return
        scope.setdefault("state", {})[_USER_STATE_KEY] = user
        await mcp.session_manager.handle_request(scope, receive, send)


mcp_endpoint = _MCPEndpoint()


@asynccontextmanager
async def mcp_session_manager() -> AsyncIterator[None]:
    """Run a fresh MCP session manager; enter once per app lifespan."""
    # streamable_http_app() is the SDK's public way to build the session
    # manager; its Starlette app is not used because MCP_PATH is routed by
    # FastAPI through mcp_endpoint. A manager can only run once, so each
    # lifespan builds a new one.
    mcp.streamable_http_app(
        streamable_http_path=MCP_PATH,
        stateless_http=True,
        json_response=True,
        # The SDK's DNS-rebinding guard protects unauthenticated local servers.
        # This endpoint requires an API token in a header, which a rebinding
        # page cannot obtain, and the guard's host allowlist would otherwise
        # have to mirror every hostname the wiki is served under.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    async with mcp.session_manager.run():
        yield
