"""Answer old wiki URLs with a 301 to the imported page (see services/page_redirect)."""

from fastapi import FastAPI
from starlette.requests import Request
from starlette.responses import Response
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import anonymous_user, get_optional_user
from app.config import settings
from app.database import get_db
from app.services.acl import resolve_page_permission
from app.services.page_redirect import find_redirect_target


class OldPathRedirects:
    """Router default handler: redirect a recorded old path, else defer to
    ``fallback`` (the SPA shell, or the plain 404 in dev)."""

    def __init__(self, fallback: ASGIApp) -> None:
        self.fallback = fallback

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in ("GET", "HEAD"):
            slug = await self._readable_target(scope)
            if slug:
                # Browsers keep a 301 forever unless told otherwise, but the
                # target can change: a re-import repoints it, a purge drops it.
                headers = {"Location": f"/page/{slug}", "Cache-Control": "no-cache"}
                await Response(status_code=301, headers=headers)(scope, receive, send)
                return
        await self.fallback(scope, receive, send)

    @staticmethod
    async def _readable_target(scope: Scope) -> str | None:
        """Slug to redirect to, only for a caller who can read the page:
        otherwise the old path would reveal that a restricted page exists."""
        db = await get_db()
        target = await find_redirect_target(db, scope["path"])
        if target is None:
            return None
        user = await get_optional_user(Request(scope))
        if user is None and settings.ANONYMOUS_READ:
            user = anonymous_user()
        if user is None:
            # 公開頁面誰都能看，它的別名網址拿來分享時不必先登入
            public = await db.execute_fetchall("SELECT 1 FROM pages WHERE id = ? AND is_public = 1", (target[0],))
            return target[1] if public else None
        if await resolve_page_permission(db, user, target[0]) == "none":
            return None
        return target[1]


def install_redirects(app: FastAPI) -> None:
    """Wrap the router's default handler; install after ``install_spa`` so
    redirects are checked before the SPA shell answers."""
    app.router.default = OldPathRedirects(app.router.default)
