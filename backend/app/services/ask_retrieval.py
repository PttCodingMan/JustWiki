"""Finds the passages of the wiki that a question is about.

Built for spoken questions in Chinese, which the full-text index (3-character
windows) rarely matches: "小孩燙到怎麼辦" shares no trigram with a page about
燒燙傷. The question is reduced to its content characters, matched as single
characters and pairs with LIKE, and every match is weighted by how rare the
term is among the pages the caller can read. Pages are then cut at their
headings and the passages scored the same way, so the answer can come from the
end of a long page.
"""
import math
import re
from dataclasses import dataclass

from app.config import settings
from app.services.acl import list_readable_page_ids
from app.services.markdown_text import heading_sections
from app.services.search import LIKE_ESCAPE, escape_like

# Longest question the Ask API and the MCP tool accept.
MAX_QUESTION_LENGTH = 500
# Each term costs a LIKE over the title and text of every page.
MAX_TERMS = 40
# Pages whose text is loaded and cut into passages.
CANDIDATE_PAGES = 10
# A passage scoring below this share of the best one is noise to a small model.
MIN_SHARE_OF_BEST = 0.35
# A single character only shows what a question is about when few pages have it.
RARE_CHAR_PAGE_SHARE = 0.1

# Question words and fillers carry no topic. Longest first, so 為什麼 goes
# before 什麼; each is replaced by a break so pairs never span one.
_STOP_PHRASES = sorted(
    [
        "怎麼辦", "怎麼樣", "怎麼", "怎樣", "如何", "為什麼", "為何", "什麼", "甚麼",
        "哪裡", "哪些", "哪個", "哪", "多少", "多久", "幾",
        "可不可以", "可以", "能不能", "要不要", "是不是", "有沒有", "會不會",
        "應該", "需要", "請問", "的時候", "時候", "的話", "如果", "還是", "或是",
        "一個", "一下", "這個", "那個", "這樣", "那樣", "東西", "才",
        "處理", "辦",
    ],
    key=len,
    reverse=True,
)
_STOP_CHARS = frozenset("的了嗎呢吧啊呀喔哦我你妳他她它們是要會在有和跟與就都也該把被很麼")
_STOP_WORDS = frozenset(
    "a an and are as at be by can do does for from how i if in is it me my of on or "
    "should the to was what when where which who why will with you your".split()
)

_CJK_RUN_RE = re.compile("[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]+")
_WORD_RE = re.compile(r"[A-Za-z0-9]+")
_STOP_RE = re.compile("|".join(map(re.escape, _STOP_PHRASES)) + "|[" + "".join(_STOP_CHARS) + "]")


@dataclass(frozen=True)
class Term:
    text: str
    # A pair or a word says more about the topic than one character.
    weight: int


@dataclass(frozen=True)
class Passage:
    slug: str
    title: str
    headings: tuple[str, ...]
    # Id of the passage's heading in the viewer; '' for text before the first.
    anchor: str
    text: str


def question_terms(question: str) -> list[Term]:
    """What to look for: words, then CJK pairs, then single CJK characters."""
    words, pairs, chars = [], [], []
    for match in _WORD_RE.finditer(question):
        word = match.group().lower()
        if len(word) > 1 and word not in _STOP_WORDS:
            words.append(word)
    for run in _CJK_RUN_RE.findall(_STOP_RE.sub(" ", question)):
        pairs.extend(run[i : i + 2] for i in range(len(run) - 1))
        chars.extend(run)
    terms = [Term(t, 2) for t in dict.fromkeys(words + pairs)]
    terms += [Term(t, 1) for t in dict.fromkeys(chars)]
    return terms[:MAX_TERMS]


async def _term_hits(db, terms: list[Term]) -> list:
    """One row per live page matching any term: for each term, whether the
    title (``t<i>``) and the text (``c<i>``) contain it."""
    columns, params = [], []
    for i, term in enumerate(terms):
        pattern = f"%{escape_like(term.text)}%"
        columns.append(
            f"p.title LIKE ? ESCAPE '{LIKE_ESCAPE}' AS t{i}, "
            f"p.content_md LIKE ? ESCAPE '{LIKE_ESCAPE}' AS c{i}"
        )
        params.extend([pattern, pattern])
    hit = " OR ".join(f"t{i} OR c{i}" for i in range(len(terms)))
    return await db.execute_fetchall(
        f"SELECT * FROM (SELECT p.id, {', '.join(columns)} FROM pages p "
        f"WHERE p.deleted_at IS NULL) WHERE {hit}",
        params,
    )


def _chunks(text: str, limit: int) -> list[str]:
    """``text`` in pieces of at most ``limit`` characters, cut between
    paragraphs where it can be."""
    pieces, current = [], ""
    for paragraph in re.split(r"\n\s*\n", text):
        while len(paragraph) > limit:
            if current:
                pieces.append(current)
                current = ""
            pieces.append(paragraph[:limit])
            paragraph = paragraph[limit:]
        joined = f"{current}\n\n{paragraph}" if current else paragraph
        if len(joined) > limit:
            pieces.append(current)
            current = paragraph
        else:
            current = joined
    if current:
        pieces.append(current)
    return pieces


async def retrieve_passages(db, user: dict, question: str) -> list[Passage]:
    """The passages to answer ``question`` from, among the pages ``user`` can
    read: best page first, a page's passages in reading order. Empty when
    nothing in the wiki is about the question."""
    terms = question_terms(question)
    if not terms:
        return []
    readable = await list_readable_page_ids(db, user)
    hits = [row for row in await _term_hits(db, terms) if row["id"] in readable]
    if not hits:
        return []

    page_count = len(readable)
    weights = {}
    distinctive = set()
    for i, term in enumerate(terms):
        pages_with = sum(1 for row in hits if row[f"t{i}"] or row[f"c{i}"])
        if not pages_with:
            continue
        rarity = math.log(1 + (page_count - pages_with + 0.5) / (pages_with + 0.5))
        weights[term.text] = term.weight * rarity
        if term.weight > 1 or pages_with <= max(1, page_count * RARE_CHAR_PAGE_SHARE):
            distinctive.add(term.text)

    def page_score(row) -> float:
        return sum(
            weights[term.text] * (bool(row[f"c{i}"]) + bool(row[f"t{i}"]))
            for i, term in enumerate(terms)
            if term.text in weights
        )

    best_pages = sorted(hits, key=page_score, reverse=True)[:CANDIDATE_PAGES]
    page_rank = {row["id"]: rank for rank, row in enumerate(best_pages)}
    rows = await db.execute_fetchall(
        "SELECT id, slug, title, content_md FROM pages "
        f"WHERE id IN ({','.join('?' * len(page_rank))}) AND deleted_at IS NULL",
        list(page_rank),
    )

    scored = []
    for row in rows:
        title = row["title"] or ""
        position = 0
        for section in heading_sections(row["content_md"] or ""):
            label = " ".join([title, *section.headings]).lower()
            for text in _chunks(section.text, settings.ASK_PASSAGE_CHARS):
                position += 1
                body = text.lower()
                found = {t for t in weights if t in body or t in label}
                if not found & distinctive:
                    continue
                score = 0.0
                for term in found:
                    count = body.count(term)
                    score += weights[term] * (count / (count + 1) + (term in label))
                passage = Passage(row["slug"], title, section.headings, section.anchor, text)
                scored.append((score, page_rank[row["id"]], position, passage))
    if not scored:
        return []

    best = max(score for score, *_ in scored)
    chosen, used = [], 0
    for item in sorted(scored, key=lambda item: -item[0]):
        if item[0] < best * MIN_SHARE_OF_BEST or len(chosen) == settings.ASK_MAX_PASSAGES:
            break
        if used + len(item[3].text) > settings.ASK_CONTEXT_CHARS:
            continue
        used += len(item[3].text)
        chosen.append(item)
    return [passage for _, _, _, passage in sorted(chosen, key=lambda item: item[1:3])]
