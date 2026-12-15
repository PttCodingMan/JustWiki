"""JustWiki REST API 中 jw 用到的部分；權限、版本、通知都由伺服器處理。"""
import mimetypes
from urllib.parse import quote
from pathlib import Path

import httpx

PAGE_LIST_SIZE = 100


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"server returned {status}: {message}")
        self.status = status


class VersionConflict(ApiError):
    pass


class Api:
    def __init__(self, base_url: str, token: str, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers={"Authorization": f"Bearer {token}"},
            transport=transport,
            timeout=60,
        )

    async def __aenter__(self) -> "Api":
        return self

    async def __aexit__(self, *exc) -> None:
        await self._client.aclose()

    async def list_pages(self) -> list[dict]:
        # 用列表 API 而不是逐頁 GET /api/pages/{slug}：後者會增加瀏覽數
        pages: dict[int, dict] = {}
        page_no = 1
        while True:
            body = await self._request(
                "GET", "/api/pages", params={"page": page_no, "per_page": PAGE_LIST_SIZE}
            )
            for page in body["pages"]:
                pages[page["id"]] = page
            if not body["pages"] or page_no * PAGE_LIST_SIZE >= body["total"]:
                return list(pages.values())
            page_no += 1

    async def get_version(self, slug: str, num: int) -> dict | None:
        try:
            return await self._request("GET", f"/api/pages/{slug}/versions/{num}")
        except ApiError as e:
            if e.status == 404:
                return None
            raise

    async def create_page(self, title: str, content: str, parent_id: int | None) -> dict:
        return await self._request(
            "POST", "/api/pages", json={"title": title, "content_md": content, "parent_id": parent_id}
        )

    async def update_page(self, slug: str, body: dict) -> dict:
        return await self._request("PUT", f"/api/pages/{slug}", json=body)

    async def set_tags(self, slug: str, current: tuple[str, ...], wanted: tuple[str, ...]) -> None:
        for name in sorted(set(wanted) - set(current)):
            await self._request("POST", f"/api/pages/{slug}/tags", json={"name": name})
        for name in sorted(set(current) - set(wanted)):
            await self._request("DELETE", f"/api/pages/{slug}/tags/{quote(name, safe='')}")

    async def get_tags(self, slug: str) -> tuple[str, ...]:
        return tuple(sorted(t["name"] for t in await self._request("GET", f"/api/pages/{slug}/tags")))

    async def delete_page(self, slug: str) -> None:
        await self._request("DELETE", f"/api/pages/{slug}")

    async def upload_media(self, path: Path) -> str:
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        body = await self._request(
            "POST", "/api/media/upload", files={"file": (path.name, path.read_bytes(), mime)}
        )
        return body["filename"]

    async def _request(self, method: str, url: str, **kwargs) -> dict:
        r = await self._client.request(method, url, **kwargs)
        if r.status_code == 409:
            raise VersionConflict(409, _error_message(r))
        if r.status_code >= 400:
            raise ApiError(r.status_code, _error_message(r))
        return r.json()


def _error_message(r: httpx.Response) -> str:
    try:
        body = r.json()
    except ValueError:
        return r.text
    detail = body.get("detail") if isinstance(body, dict) else body
    if isinstance(detail, dict):
        return detail.get("message") or str(detail)
    return str(detail)
