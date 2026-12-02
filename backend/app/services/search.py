import json
import re

from app.services.acl import list_readable_page_ids

# Index-side: FTS5 trigram tokenizer slides a 3-char window over the raw text,
# so we don't need to pre-segment. Kept as a no-op for callers/tests that import it.
def segment(text: str) -> str:
    """Index-side identity. The FTS5 trigram tokenizer handles CJK on its own."""
    return text


# ── Query-side tokenization ────────────────────────────────────────────────
#
# The trigram tokenizer indexes overlapping 3-char windows. A naive query like
# `q_seg.split()` produces a single token for whitespace-less CJK questions,
# which then becomes one FTS5 phrase requiring the *entire* question string to
# appear contiguously in the page — so natural-language CJK questions miss
# pages that only contain individual keywords.
#
# Fix: build the FTS query from the same kind of trigrams the index uses.
# CJK runs are sliced into overlapping 3-grams; ASCII words ≥3 chars are kept
# as phrases. Everything is ORed so any matching trigram counts.
#
# For queries where FTS still finds nothing (e.g. "我們的志工是誰?" against a
# page that only contains the bigram "志工" without any matching 3-gram), we
# expose a richer LIKE-fallback word list: original whitespace tokens plus
# 2-char windows of every CJK run. The router tries FTS first, then LIKE.
#
# Both of those are loose (any term counts), which suits questions but not
# keyword lists, so `search_readable_pages` first runs a strict pass that
# requires every whitespace-separated term, and only falls back to the loose
# passes when nothing matches all of them.

_CJK_RE = re.compile(
    "["
    "぀-ゟ"      # Hiragana
    "゠-ヿ"      # Katakana
    "㐀-䶿"      # CJK Extension A
    "一-鿿"      # CJK Unified Ideographs
    "가-힯"      # Hangul Syllables
    "豈-﫿"      # CJK Compatibility Ideographs
    "]+"
)
_WORD_RE = re.compile(r"[A-Za-z0-9]+")

# Trigram tokenizer requires ≥3 chars per token. Mirrored here so callers
# don't depend on router-private constants.
TRIGRAM_MIN_LEN = 3


def _escape_fts_phrase(s: str) -> str:
    return s.replace('"', '""')


# ── LIKE fallback escaping ─────────────────────────────────────────────────
#
# When FTS misses we fall back to LIKE patterns. SQLite LIKE treats `%` and
# `_` as wildcards; we escape them with a backslash and tell SQLite about it
# via `ESCAPE '\\'`. The escape character itself must also be escaped.

LIKE_ESCAPE = "\\"


def escape_like(s: str) -> str:
    """Escape `%`, `_`, and `\\` so the value is matched literally by LIKE."""
    return (
        s.replace(LIKE_ESCAPE, LIKE_ESCAPE * 2)
        .replace("%", LIKE_ESCAPE + "%")
        .replace("_", LIKE_ESCAPE + "_")
    )


def build_fts_query(question: str) -> str | None:
    """Build an FTS5 MATCH expression that aligns with the trigram index.

    Returns None when the question yields no usable tokens (e.g. only 1–2 char
    CJK or short ASCII), signalling that callers should skip FTS and use the
    LIKE fallback directly.
    """
    parts: list[str] = []
    seen: set[str] = set()

    def add(tok: str) -> None:
        if tok and tok not in seen:
            seen.add(tok)
            parts.append(f'"{_escape_fts_phrase(tok)}"')

    for m in _CJK_RE.finditer(question):
        run = m.group()
        # Empty range when len(run) < TRIGRAM_MIN_LEN — short runs are skipped
        # here and picked up by build_like_words for the LIKE fallback.
        for i in range(len(run) - TRIGRAM_MIN_LEN + 1):
            add(run[i : i + TRIGRAM_MIN_LEN])

    for m in _WORD_RE.finditer(question):
        w = m.group()
        if len(w) >= TRIGRAM_MIN_LEN:
            add(w)

    return " OR ".join(parts) if parts else None


# Each term the LIKE passes keep costs a scan of every readable page's text,
# so only this many distinct (case-insensitive, as LIKE is) terms are used.
MAX_SEARCH_TERMS = 32
# Longest query the HTTP API accepts.
MAX_QUERY_LENGTH = 1000


def build_like_words(question: str) -> list[str]:
    """Words for the LIKE fallback.

    Includes original whitespace-split tokens (preserves user-intended
    boundaries — e.g. "80%" stays intact so the LIKE escape treats it
    literally) plus 2-char windows of every CJK run, so natural-language
    CJK questions still hit pages where keywords appear as 2-char terms.
    """
    out: list[str] = []
    seen: set[str] = set()

    def add(w: str) -> None:
        if w and w.casefold() not in seen and len(out) < MAX_SEARCH_TERMS:
            seen.add(w.casefold())
            out.append(w)

    for w in question.split():
        add(w)

    for m in _CJK_RE.finditer(question):
        run = m.group()
        if len(run) == 1:
            add(run)
        else:
            for i in range(len(run) - 1):
                add(run[i : i + 2])

    return out


def split_terms(question: str) -> list[str]:
    """The whitespace-separated terms of ``question``, deduplicated, in order.

    These are the keywords the reader separated on purpose; the strict pass
    requires every one of them to appear in a page.
    """
    out: list[str] = []
    seen: set[str] = set()
    for t in question.split():
        if t.casefold() not in seen:
            seen.add(t.casefold())
            out.append(t)
    return out[:MAX_SEARCH_TERMS]


def build_strict_fts_query(terms: list[str]) -> str | None:
    """FTS5 expression requiring every term of ≥3 chars as a substring.

    With the trigram tokenizer a quoted phrase matches anywhere inside the
    text, CJK included, so ``"單一登入"`` finds ``上週單一登入出了狀況``.
    Shorter terms can't be expressed as trigrams; the caller matches those
    with LIKE instead. Returns None when no term is long enough.
    """
    phrases = [
        f'"{_escape_fts_phrase(t)}"' for t in terms if len(t) >= TRIGRAM_MIN_LEN
    ]
    return " AND ".join(phrases) if phrases else None


# ── Querying ───────────────────────────────────────────────────────────────


def snippet_text(text: str, query: str, max_len: int = 200) -> str:
    """Plain-text window of ``text`` around the first query-word match."""
    query_words = [w for w in query.split() if w]
    if not query_words:
        return text[:max_len]

    # Find the first matching position
    lower_text = text.lower()
    best_pos = len(text)
    for w in query_words:
        pos = lower_text.find(w.lower())
        if pos != -1 and pos < best_pos:
            best_pos = pos

    if best_pos == len(text):
        best_pos = 0

    start = max(0, best_pos - 60)
    end = min(len(text), start + max_len)
    snippet = text[start:end]
    if start > 0:
        snippet = "..." + snippet
    if end < len(text):
        snippet = snippet + "..."

    return snippet


async def _search_fts(db, fts_query, tag, readable_json, per_page, offset):
    """Full-text search via FTS5 MATCH (trigram or unicode61)."""
    if tag:
        count_sql = """
            SELECT COUNT(DISTINCT p.id) as cnt
            FROM search_index
            JOIN pages p ON CAST(search_index.page_id AS INTEGER) = p.id
            JOIN page_tags pt ON pt.page_id = p.id
            JOIN tags t ON t.id = pt.tag_id
            WHERE search_index MATCH ? AND t.name = ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
        """
        count_rows = await db.execute_fetchall(count_sql, [fts_query, tag, readable_json])
        total = count_rows[0]["cnt"]

        search_sql = """
            SELECT DISTINCT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count
            FROM search_index
            JOIN pages p ON CAST(search_index.page_id AS INTEGER) = p.id
            JOIN page_tags pt ON pt.page_id = p.id
            JOIN tags t ON t.id = pt.tag_id
            WHERE search_index MATCH ? AND t.name = ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
            ORDER BY search_index.rank
            LIMIT ? OFFSET ?
        """
        rows = await db.execute_fetchall(
            search_sql, [fts_query, tag, readable_json, per_page, offset]
        )
    else:
        count_sql = """
            SELECT COUNT(*) as cnt
            FROM search_index
            JOIN pages p ON CAST(search_index.page_id AS INTEGER) = p.id
            WHERE search_index MATCH ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
        """
        count_rows = await db.execute_fetchall(count_sql, [fts_query, readable_json])
        total = count_rows[0]["cnt"]

        search_sql = """
            SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count
            FROM search_index
            JOIN pages p ON CAST(search_index.page_id AS INTEGER) = p.id
            WHERE search_index MATCH ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
            ORDER BY search_index.rank
            LIMIT ? OFFSET ?
        """
        rows = await db.execute_fetchall(
            search_sql, [fts_query, readable_json, per_page, offset]
        )
    return rows, total


async def _search_like(db, words, tag, readable_json, per_page, offset):
    """LIKE-based fallback for queries shorter than 3 characters.

    Matches any term (OR semantics) to stay consistent with the FTS path.
    `%` and `_` in user input are escaped so they are treated literally.
    """
    like_clauses = " OR ".join(
        f"p.title LIKE ? ESCAPE '{LIKE_ESCAPE}' "
        f"OR p.content_md LIKE ? ESCAPE '{LIKE_ESCAPE}'"
        for _ in words
    )
    like_clauses = f"({like_clauses})"
    like_params = []
    for w in words:
        pattern = f"%{escape_like(w)}%"
        like_params.extend([pattern, pattern])

    if tag:
        count_sql = f"""
            SELECT COUNT(DISTINCT p.id) as cnt
            FROM pages p
            JOIN page_tags pt ON pt.page_id = p.id
            JOIN tags t ON t.id = pt.tag_id
            WHERE {like_clauses} AND t.name = ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
        """
        count_rows = await db.execute_fetchall(
            count_sql, like_params + [tag, readable_json]
        )
        total = count_rows[0]["cnt"]

        search_sql = f"""
            SELECT DISTINCT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count
            FROM pages p
            JOIN page_tags pt ON pt.page_id = p.id
            JOIN tags t ON t.id = pt.tag_id
            WHERE {like_clauses} AND t.name = ? AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
            ORDER BY p.updated_at DESC
            LIMIT ? OFFSET ?
        """
        rows = await db.execute_fetchall(
            search_sql, like_params + [tag, readable_json, per_page, offset]
        )
    else:
        count_sql = f"""
            SELECT COUNT(*) as cnt
            FROM pages p
            WHERE {like_clauses} AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
        """
        count_rows = await db.execute_fetchall(
            count_sql, like_params + [readable_json]
        )
        total = count_rows[0]["cnt"]

        search_sql = f"""
            SELECT p.id, p.slug, p.title, p.content_md, p.updated_at, p.view_count
            FROM pages p
            WHERE {like_clauses} AND p.deleted_at IS NULL
              AND p.id IN (SELECT value FROM json_each(?))
            ORDER BY p.updated_at DESC
            LIMIT ? OFFSET ?
        """
        rows = await db.execute_fetchall(
            search_sql, like_params + [readable_json, per_page, offset]
        )
    return rows, total


async def _search_strict(db, terms, tag, readable_json, per_page, offset):
    """Pages containing every term: long terms via FTS, short ones via LIKE.

    Ranked by FTS relevance when any term reached the index, otherwise by
    recency like the LIKE fallback.
    """
    fts_query = build_strict_fts_query(terms)
    if fts_query is not None:
        from_sql = (
            "FROM search_index "
            "JOIN pages p ON CAST(search_index.page_id AS INTEGER) = p.id"
        )
        where = ["search_index MATCH ?"]
        params: list = [fts_query]
        order = "search_index.rank"
    else:
        from_sql = "FROM pages p"
        where, params = [], []
        order = "p.updated_at DESC"

    for t in terms:
        if len(t) < TRIGRAM_MIN_LEN:
            where.append(
                f"(p.title LIKE ? ESCAPE '{LIKE_ESCAPE}' "
                f"OR p.content_md LIKE ? ESCAPE '{LIKE_ESCAPE}')"
            )
            pattern = f"%{escape_like(t)}%"
            params.extend([pattern, pattern])

    if tag:
        from_sql += (
            " JOIN page_tags pt ON pt.page_id = p.id"
            " JOIN tags t ON t.id = pt.tag_id"
        )
        where.append("t.name = ?")
        params.append(tag)

    where.append("p.deleted_at IS NULL")
    where.append("p.id IN (SELECT value FROM json_each(?))")
    params.append(readable_json)
    where_sql = " AND ".join(where)

    count_rows = await db.execute_fetchall(
        f"SELECT COUNT(DISTINCT p.id) as cnt {from_sql} WHERE {where_sql}", params
    )
    rows = await db.execute_fetchall(
        f"""SELECT DISTINCT p.id, p.slug, p.title, p.content_md, p.updated_at,
                   p.view_count
            {from_sql}
            WHERE {where_sql}
            ORDER BY {order}
            LIMIT ? OFFSET ?""",
        params + [per_page, offset],
    )
    return rows, count_rows[0]["cnt"]


async def _list_by_tag(db, tag, readable_json, per_page, offset):
    """Browse every readable page carrying ``tag`` (no search terms)."""
    where = """
        FROM pages p
        JOIN page_tags pt ON pt.page_id = p.id
        JOIN tags t ON t.id = pt.tag_id
        WHERE t.name = ? AND p.deleted_at IS NULL
          AND p.id IN (SELECT value FROM json_each(?))
    """
    count_rows = await db.execute_fetchall(
        f"SELECT COUNT(DISTINCT p.id) as cnt {where}", (tag, readable_json)
    )
    rows = await db.execute_fetchall(
        f"""SELECT DISTINCT p.id, p.slug, p.title, p.content_md, p.updated_at,
                   p.view_count
            {where}
            ORDER BY p.updated_at DESC
            LIMIT ? OFFSET ?""",
        (tag, readable_json, per_page, offset),
    )
    return rows, count_rows[0]["cnt"]


async def search_readable_pages(
    db, user: dict, q: str, tag: str | None, page: int, per_page: int
) -> tuple[list, int]:
    """Search the pages ``user`` can read. Returns ``(rows, total)``.

    With no usable search terms but a ``tag``, lists every readable page with
    that tag (the Home page's tag chips link here with an empty query).
    """
    offset = (page - 1) * per_page

    fts_query = build_fts_query(q)
    like_words = build_like_words(q)
    tag_only = fts_query is None and not like_words
    if tag_only and not tag:
        return [], 0

    readable = await list_readable_page_ids(db, user)
    if not readable:
        return [], 0
    readable_json = json.dumps(list(readable))

    if tag_only:
        return await _list_by_tag(db, tag, readable_json, per_page, offset)

    # Strict pass first: every whitespace-separated term must appear. This is
    # what keyword queries ("部署 伺服器", "deployment server") mean, and the
    # loose passes below would rank pages with only one of the terms — or
    # ignore a 2-char CJK term outright — ahead of the ones the reader wants.
    # A natural-language question rarely matches strictly, so it falls
    # through to the loose trigram/bigram passes as before.
    rows, total = await _search_strict(
        db, split_terms(q), tag, readable_json, per_page, offset
    )
    if total:
        return rows, total

    if fts_query is not None:
        rows, total = await _search_fts(
            db, fts_query, tag, readable_json, per_page, offset
        )
    # FTS may legitimately return zero rows when the question's trigrams don't
    # overlap any indexed page (typical for natural-language CJK questions).
    # Fall back to LIKE — slower but matches keywords as substrings.
    if total == 0 and like_words:
        rows, total = await _search_like(
            db, like_words, tag, readable_json, per_page, offset
        )
    return rows, total


# ── Index maintenance ──────────────────────────────────────────────────────


async def rebuild_search_index(db, page_id: int, title: str, content_md: str):
    """Update the FTS5 search index for a page."""
    title_seg = segment(title)
    content_seg = segment(content_md)

    await db.execute(
        "DELETE FROM search_index WHERE page_id = ?", (str(page_id),)
    )
    await db.execute(
        "INSERT INTO search_index (page_id, title, content_segmented) VALUES (?, ?, ?)",
        (str(page_id), title_seg, content_seg),
    )


async def remove_from_search_index(db, page_id: int):
    """Remove a page from the search index."""
    await db.execute(
        "DELETE FROM search_index WHERE page_id = ?", (str(page_id),)
    )
