"""The MCP server object and what its tools share: the database and user of a
call, the write scope check and the conflict error."""
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations

from app import __version__
from app.database import get_db, request_db_context

USER_STATE_KEY = "justwiki_mcp_user"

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


READ_ONLY = ToolAnnotations(read_only_hint=True)


def _current_user(ctx: Context) -> dict:
    return getattr(ctx.request_context.request.state, USER_STATE_KEY)


@asynccontextmanager
async def tool_scope(ctx: Context) -> AsyncIterator[tuple[object, dict]]:
    # Stateless MCP requests run in the session manager's task group, not in
    # the HTTP request's task, so the request's DB binding is not visible here.
    async with request_db_context():
        try:
            yield await get_db(), _current_user(ctx)
        except HTTPException as exc:
            detail = exc.detail
            if isinstance(detail, dict) and detail.get("error") == "conflict":
                raise conflict_error(detail["current_version"]) from exc
            raise ToolError(str(detail)) from exc


def conflict_error(current_version: int) -> ToolError:
    return ToolError(
        "This page was modified by someone else since your base_version. "
        f"The current version is {current_version}; read the page again and retry."
    )


def require_write_scope(user: dict) -> None:
    if user.get("token_scope") != "write":
        raise ToolError("This API token is read-only; create a token with write scope to edit pages")
