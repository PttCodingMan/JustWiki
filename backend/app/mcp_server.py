"""MCP endpoint at /mcp: exposes the wiki to AI agents over Streamable HTTP.

Clients authenticate with a personal API token (`Authorization: Bearer
jwk_…`); every tool runs as the token's owner, through the same ACL and
query services the REST API uses.
"""
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, Field
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import Receive, Scope, Send

from app import __version__
from app.auth import API_TOKEN_PREFIX, resolve_request_credentials
from app.database import get_db, request_db_context
from app.services.acl import load_page_access
from app.services import page_queries
from app.services.search import search_readable_pages, snippet_text

MCP_PATH = "/mcp"
_USER_STATE_KEY = "justwiki_mcp_user"

mcp = MCPServer(
    name="JustWiki",
    version=__version__,
    instructions=(
        "JustWiki is a team wiki of Markdown pages arranged in a tree. Pages are "
        "addressed by slug; [[slug]] in page content links to another page. Use "
        "search_pages to find pages, read_page for full content, and "
        "list_child_pages / get_backlinks to navigate."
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


class SearchResults(BaseModel):
    results: list[SearchHit]
    total: int


class PageContent(PageRef):
    content_md: str
    version: int
    page_type: str
    updated_at: str | None
    author_name: str | None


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
            raise ToolError(str(exc.detail)) from exc


def _page_refs(rows: list[dict]) -> PageList:
    return PageList(pages=[PageRef(slug=r["slug"], title=r["title"]) for r in rows])


@mcp.tool()
async def search_pages(
    query: str,
    ctx: Context,
    limit: Annotated[int, Field(ge=1, le=50)] = 10,
) -> SearchResults:
    """Full-text search over page titles and content (CJK supported). Returns
    matching pages with a short plain-text snippet around the first match."""
    async with _tool_scope(ctx) as (db, user):
        rows, total = await search_readable_pages(db, user, query, None, 1, limit)
    return SearchResults(
        results=[
            SearchHit(
                slug=r["slug"],
                title=r["title"],
                snippet=snippet_text(r["content_md"], query),
                updated_at=r["updated_at"],
            )
            for r in rows
        ],
        total=total,
    )


@mcp.tool()
async def read_page(slug: str, ctx: Context) -> PageContent:
    """Full Markdown content of a page, with its current version number."""
    async with _tool_scope(ctx) as (db, user):
        access = await load_page_access(db, user, slug, "read")
        page = await page_queries.fetch_page_detail(db, access.page["id"])
    return PageContent(
        slug=page["slug"],
        title=page["title"],
        content_md=page["content_md"],
        version=page["version"],
        page_type=page["page_type"],
        updated_at=page["updated_at"],
        author_name=page["author_name"],
    )


@mcp.tool()
async def list_child_pages(ctx: Context, slug: str | None = None) -> PageList:
    """Direct children of the page `slug`; omit `slug` to list the top-level
    pages of the wiki."""
    async with _tool_scope(ctx) as (db, user):
        parent_id = None
        if slug is not None:
            parent_id = (await load_page_access(db, user, slug, "read")).page["id"]
        rows = await page_queries.list_child_pages(db, user, parent_id)
    return _page_refs(rows)



@mcp.tool()
async def get_backlinks(slug: str, ctx: Context) -> PageList:
    """Pages whose content links to the page `slug`."""
    async with _tool_scope(ctx) as (db, user):
        page_id = (await load_page_access(db, user, slug, "read")).page["id"]
        rows = await page_queries.list_backlinks(db, user, page_id)
    return _page_refs(rows)


async def _unauthorized(scope: Scope, receive: Receive, send: Send) -> None:
    response = JSONResponse(
        {"detail": "An API token is required (Authorization: Bearer jwk_…)"},
        status_code=401,
        headers={"WWW-Authenticate": "Bearer"},
    )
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
