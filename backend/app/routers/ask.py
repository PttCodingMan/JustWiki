"""Built-in question answering over the wiki's own pages.

One fixed pass: find the passages the question is about among the pages the
caller can read, then have a model served over an OpenAI-compatible API write
one answer from them. Meant for offline use with a small local model, which
handles a fixed pass far better than the tool calls MCP needs. Off unless
ASK_BASE_URL is set.
"""
import math
import time
from dataclasses import dataclass
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, Field, field_validator

from app.auth import anonymous_user, get_optional_user
from app.config import settings
from app.database import get_db
from app.services import ask_model, site_settings
from app.services.ask_prompt import (
    AskTurn,
    build_messages,
    cited_numbers,
    is_refusal,
    refusal_for,
)
from app.services.ask_retrieval import Passage, retrieve_passages
from app.services.client_ip import client_ip

router = APIRouter(prefix="/api/ask", tags=["ask"])

MAX_QUESTION_LENGTH = 500
MAX_HISTORY_TURNS = 20

# In-memory, like the login and public-page limiters: per process, reset on
# restart, and relying on the single worker. An answer keeps a CPU-bound
# model busy for a long time, so each caller gets one at a time on top of
# the per-minute limit.
_RATE_LIMIT_WINDOW = 60  # seconds
_MAX_CALLERS = 10_000
_recent_questions: dict[str, list[float]] = {}
_answering: set[str] = set()


def reset_limits() -> None:
    _recent_questions.clear()
    _answering.clear()


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=MAX_QUESTION_LENGTH)
    # Earlier turns of the same conversation, oldest first. Only the latest
    # ones that fit ASK_HISTORY_CHARS reach the model.
    history: list[AskTurn] = Field(default_factory=list, max_length=MAX_HISTORY_TURNS)

    @field_validator("question")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("question is empty")
        return value.strip()


@dataclass
class PreparedAsk:
    question: str
    passages: list[Passage]
    messages: list[dict]


async def _asker(request: Request) -> dict | None:
    """The user to answer for, or None when the caller may not ask. Guests
    need both ANONYMOUS_READ and the ``ask_allow_guests`` site setting."""
    user = await get_optional_user(request)
    if user is not None:
        return user
    if settings.ANONYMOUS_READ and await site_settings.get_bool("ask_allow_guests"):
        return anonymous_user()
    return None


def _check_rate_limit(caller: str) -> None:
    limit = settings.ASK_RATE_LIMIT_PER_MINUTE
    if limit <= 0:
        return
    now = time.monotonic()
    # pop+reinsert so insertion order tracks recency for the eviction below.
    asked = [t for t in _recent_questions.pop(caller, []) if now - t < _RATE_LIMIT_WINDOW]
    if len(asked) >= limit:
        _recent_questions[caller] = asked
        retry_after = math.ceil(_RATE_LIMIT_WINDOW - (now - asked[0]))
        raise HTTPException(
            status_code=429,
            detail="Too many questions. Please wait before asking again.",
            headers={"Retry-After": str(max(retry_after, 1))},
        )
    asked.append(now)
    _recent_questions[caller] = asked
    if len(_recent_questions) > _MAX_CALLERS:
        for stale in list(_recent_questions)[: len(_recent_questions) - _MAX_CALLERS]:
            _recent_questions.pop(stale, None)


async def _prepare(body: AskRequest, request: Request):
    """Everything that can refuse the request or needs the database, done
    before the stream starts. Holds the caller's one answer slot until the
    response has ended."""
    if not settings.ask_enabled:
        raise HTTPException(status_code=404, detail="Not found")
    user = await _asker(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Login required")
    caller = f"ip:{client_ip(request)}" if user.get("anonymous") else f"user:{user['id']}"
    if caller in _answering:
        raise HTTPException(status_code=429, detail="An answer is already being written.")
    _check_rate_limit(caller)

    _answering.add(caller)
    try:
        # A follow-up such as "然後呢" names no topic of its own, so the
        # previous question takes part in the search.
        earlier = next((t.content for t in reversed(body.history) if t.role == "user"), "")
        passages = await retrieve_passages(
            await get_db(), user, f"{body.question} {earlier[:MAX_QUESTION_LENGTH]}"
        )
        yield PreparedAsk(body.question, passages, build_messages(passages, body.history, body.question))
    finally:
        _answering.discard(caller)


def _source(number: int, passage: Passage) -> dict:
    url = f"/page/{passage.slug}"
    if passage.anchor:
        url += f"#{quote(passage.anchor)}"
    return {
        "n": number,
        "slug": passage.slug,
        "title": passage.title,
        "heading": passage.headings[-1] if passage.anchor else "",
        "anchor": passage.anchor,
        "url": url,
    }


def _closing_events(passages: list[Passage], answer: str):
    refused = is_refusal(answer)
    cited = cited_numbers(answer, len(passages))
    # An answer that used the passages but named none still owes the reader
    # a way to check it: list what it was given, marked as not cited.
    listed = cited if cited or refused else range(1, len(passages) + 1)
    yield ServerSentEvent(event="sources", data={
        "cited": bool(cited) or refused,
        "sources": [_source(n, passages[n - 1]) for n in listed],
    })
    yield ServerSentEvent(event="done", data={"refused": refused})


@router.get("/status")
async def ask_status(request: Request):
    """Whether the caller can ask, and whether the model server answers right
    now. ``enabled`` false means the Ask page should not be offered at all."""
    enabled = settings.ask_enabled and await _asker(request) is not None
    available = enabled and await ask_model.is_available()
    return {
        "enabled": enabled,
        "available": available,
        "start_hint": settings.ASK_START_HINT if enabled and not available else "",
    }


@router.post("", response_class=EventSourceResponse)
async def ask(prepared: PreparedAsk = Depends(_prepare)):
    """Server-Sent Events: ``delta`` {text} as the answer is written, then
    ``sources`` {cited, sources: [{n, slug, title, heading, anchor, url}]} and
    ``done`` {refused}; or ``error`` {code} if the model server fails."""
    if not prepared.passages:
        # Nothing in the wiki is about the question: answering would be
        # guesswork, so the model is not asked at all.
        yield ServerSentEvent(event="delta", data={"text": refusal_for(prepared.question)})
        for event in _closing_events([], refusal_for(prepared.question)):
            yield event
        return

    answer = []
    try:
        async for text in ask_model.stream_answer(prepared.messages):
            answer.append(text)
            yield ServerSentEvent(event="delta", data={"text": text})
        if not "".join(answer).strip():
            raise ask_model.ModelError("model_error")
    except ask_model.ModelError as exc:
        yield ServerSentEvent(event="error", data={"code": exc.code})
        return
    for event in _closing_events(prepared.passages, "".join(answer)):
        yield event
