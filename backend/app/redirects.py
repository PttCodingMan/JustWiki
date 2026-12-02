"""Answer old wiki URLs with a 301 to the imported page (see services/page_redirect)."""

from fastapi import FastAPI
from starlette.responses import Response
from starlette.types import ASGIApp, Receive, Scope, Send

from app.database import get_db
from app.services.page_redirect import find_redirect_slug


class OldPathRedirects:
    """Router default handler: redirect a recorded old path, else defer to
    ``fallback`` (the SPA shell, or the plain 404 in dev)."""

    def __init__(self, fallback: ASGIApp) -> None:
        self.fallback = fallback

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in ("GET", "HEAD"):
            slug = await find_redirect_slug(await get_db(), scope["path"])
            if slug:
                # Browsers keep a 301 forever unless told otherwise, but the
                # target can change: a re-import repoints it, a purge drops it.
                headers = {"Location": f"/page/{slug}", "Cache-Control": "no-cache"}
                await Response(status_code=301, headers=headers)(scope, receive, send)
                return
        await self.fallback(scope, receive, send)


def install_redirects(app: FastAPI) -> None:
    """Wrap the router's default handler; install after ``install_spa`` so
    redirects are checked before the SPA shell answers."""
    app.router.default = OldPathRedirects(app.router.default)
