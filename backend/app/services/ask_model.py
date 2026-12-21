"""Client for the model server behind the built-in Q&A: any server with an
OpenAI-compatible ``/chat/completions`` (llama.cpp's llama-server, Ollama)."""
import json
import logging
from collections.abc import AsyncIterator

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

# Seconds the status check waits; a model server on the same machine answers
# at once or not at all.
_PROBE_TIMEOUT = 2.0


class ModelError(Exception):
    """The model server gave no usable answer. ``code`` is what the API reports;
    the server's own words stay in the log, since they can hold its address or
    account details."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _url(path: str) -> str:
    return f"{settings.ASK_BASE_URL.strip().rstrip('/')}/{path}"


def _headers() -> dict:
    key = settings.ASK_API_KEY.get_secret_value()
    return {"Authorization": f"Bearer {key}"} if key else {}


async def is_available() -> bool:
    try:
        async with httpx.AsyncClient(timeout=_PROBE_TIMEOUT) as client:
            return (await client.get(_url("models"), headers=_headers())).status_code == 200
    except httpx.HTTPError:
        return False


async def stream_answer(messages: list[dict]) -> AsyncIterator[str]:
    """The answer's text as the model writes it. Closing the iterator closes
    the connection, which is how the model server learns to stop."""
    payload = {
        "model": settings.ASK_MODEL,
        "messages": messages,
        "stream": True,
        "max_tokens": settings.ASK_MAX_TOKENS,
        "temperature": settings.ASK_TEMPERATURE,
        **(json.loads(settings.ASK_EXTRA_BODY) if settings.ASK_EXTRA_BODY.strip() else {}),
    }
    timeout = httpx.Timeout(connect=5.0, read=settings.ASK_TIMEOUT_SECONDS, write=10.0, pool=5.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream(
                "POST", _url("chat/completions"), headers=_headers(), json=payload
            ) as response:
                if response.status_code >= 400:
                    detail = (await response.aread()).decode(errors="replace")[:500]
                    logger.warning("Model server answered %s: %s", response.status_code, detail)
                    raise ModelError("model_error")
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        chunk = json.loads(data)
                        choices = chunk.get("choices") or []
                    except (ValueError, AttributeError):
                        logger.warning("Model server sent an unreadable chunk: %.200s", data)
                        raise ModelError("model_error") from None
                    if chunk.get("error"):
                        logger.warning("Model server reported an error: %.500s", data)
                        raise ModelError("model_error")
                    # Reasoning models send their thinking as reasoning_content;
                    # only the answer itself is passed on.
                    text = (choices[0].get("delta") or {}).get("content") if choices else None
                    if text:
                        yield text
    except httpx.TimeoutException:
        raise ModelError("model_timeout") from None
    except httpx.TransportError as exc:
        logger.warning("Model server unreachable: %s", type(exc).__name__)
        raise ModelError("model_unavailable") from None
