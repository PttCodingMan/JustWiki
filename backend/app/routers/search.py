import html
import re
from functools import lru_cache
from fastapi import APIRouter, Depends, HTTPException, Query
from app.auth import get_current_user
from app.database import get_db
from app.services.markdown_text import markdown_to_plain
from app.services.search import MAX_QUERY_LENGTH, search_readable_pages, snippet_text

router = APIRouter(prefix="/api/search", tags=["search"])


# 每筆結果都要把整頁 Markdown 轉成純文字（linkify 的正規式很貴），是搜尋最重的一步；
# 常見頁面會反覆出現在結果裡，以內容本身為鍵，頁面一改內容就換鍵，不會拿到舊文字
@lru_cache(maxsize=256)
def _plain_text(markdown: str, code: bool) -> str:
    return markdown_to_plain(markdown, code=code)


def make_snippet(text: str, query: str, max_len: int = 200) -> str:
    """Extract a snippet around the first match and wrap matches in <mark>.

    The window comes from the prose when a query word appears there; code
    blocks (diagram sources included) are only shown when the match is
    nowhere else, since their syntax reads as noise in a result list."""
    query_words = [w for w in query.split() if w]
    prose = _plain_text(text, False)
    lowered = prose.casefold()
    source = prose if any(w.casefold() in lowered for w in query_words) else _plain_text(text, True)
    snippet = snippet_text(source, query, max_len)

    # Escape first so the snippet is safe to render as HTML, then highlight.
    snippet = html.escape(snippet)
    for w in query_words:
        if w:
            pattern = re.compile(re.escape(html.escape(w)), re.IGNORECASE)
            snippet = pattern.sub(lambda m: f"<mark>{m.group()}</mark>", snippet)

    return snippet


@router.get("")
async def search_pages(
    q: str = Query("", max_length=MAX_QUERY_LENGTH),
    tag: str | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    user=Depends(get_current_user),
):
    # A tag alone is a valid query (browse by tag); otherwise q is required.
    if not q.strip() and not tag:
        raise HTTPException(status_code=422, detail="q or tag is required")
    db = await get_db()
    rows, total = await search_readable_pages(db, user, q, tag, page, per_page)

    results = []
    for r in rows:
        row = dict(r)
        results.append({
            "id": row["id"],
            "slug": row["slug"],
            "title": row["title"],
            "snippet": make_snippet(row["content_md"], q),
            "updated_at": row["updated_at"],
            "view_count": row["view_count"],
        })

    return {"results": results, "total": total, "page": page, "per_page": per_page}
