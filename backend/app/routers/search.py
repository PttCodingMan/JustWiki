import html
import re
from fastapi import APIRouter, Depends, HTTPException, Query
from app.auth import get_current_user
from app.database import get_db
from app.services.markdown_text import markdown_to_plain
from app.services.search import MAX_QUERY_LENGTH, search_readable_pages, snippet_text

router = APIRouter(prefix="/api/search", tags=["search"])


def make_snippet(text: str, query: str, max_len: int = 200) -> str:
    """Extract a snippet around the first match and wrap matches in <mark>."""
    query_words = [w for w in query.split() if w]
    snippet = snippet_text(markdown_to_plain(text), query, max_len)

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
