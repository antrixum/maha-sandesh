"""Every Gemini call this service makes goes through here, so each one is logged to
ai_usage with its tokens and cost. Do not call the Gemini client anywhere else.
"""
import contextvars
import logging
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager

import db
from config import EMBED_MODEL
from genai_client import embedding_location, make_genai_client, vertex_location

log = logging.getLogger("knowledge.ai")

# USD per 1M tokens: (input, cached input, output). Vertex AI standard rates on the
# global endpoint, https://cloud.google.com/vertex-ai/generative-ai/pricing, read
# 18 Dec 2026. A model that is not listed is logged without a cost.
PRICES = {
    "gemini-3.1-flash-lite": (0.25, 0.025, 1.50),
    "gemini-3.5-flash-lite": (0.30, 0.03, 2.50),
    "gemini-3.5-flash": (1.50, 0.15, 9.00),
    "gemini-embedding-001": (0.15, 0.15, 0.0),
}
REGIONAL_SURCHARGE = 1.1  # Gemini 3 text models outside "global"; embeddings have one price

# Logging runs on its own thread: it must never slow down or break an answer.
_writer = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ai-usage")


_clients: dict[bool, object] = {}
_clients_lock = threading.Lock()


def _client(for_embeddings: bool):
    """One client of each kind, made once. Under a lock: threads calling at the same time must
    not each make one, because a client nobody keeps is closed while its request is running."""
    with _clients_lock:
        if for_embeddings not in _clients:
            _clients[for_embeddings] = make_genai_client(for_embeddings=for_embeddings)
        return _clients[for_embeddings]


def cost_usd(model: str, input_tokens: int, output_tokens: int = 0, cached_tokens: int = 0, location: str = "global") -> float | None:
    price = PRICES.get(model)
    if price is None:
        return None
    per_input, per_cached, per_output = price
    total = (input_tokens - cached_tokens) * per_input + cached_tokens * per_cached + output_tokens * per_output
    if location != "global" and model != EMBED_MODEL:
        total *= REGIONAL_SURCHARGE
    return round(total / 1_000_000, 6)


def _save(row: dict) -> bool:
    try:
        db.insert("ai_usage", row)
        return True
    except Exception as err:  # noqa: BLE001
        log.error("AI call not logged to ai_usage (%s, %s): %s", row["purpose"], row["model"], err)
        return False


class Tally:
    """The calls made while track() is open: their cost and tokens, known at once (ai_usage rows
    are written a moment later)."""

    def __init__(self, ref: str | None):
        self.ref = ref
        self.calls = 0
        self.cost = 0.0
        self.input_tokens = self.output_tokens = 0
        self.models: dict[str, int] = {}  # model -> calls
        self.prompts: set[str] = set()  # prompt versions
        self._lock = threading.Lock()

    def add(self, usage: "Usage") -> None:
        with self._lock:
            self.calls += 1
            self.cost += usage.cost or 0.0
            self.input_tokens += usage.input_tokens
            self.output_tokens += usage.output_tokens
            self.models[usage.model] = self.models.get(usage.model, 0) + 1
            if usage.prompt_version:
                self.prompts.add(usage.prompt_version)


_tally: contextvars.ContextVar[Tally | None] = contextvars.ContextVar("ai_tally", default=None)


@contextmanager
def track(ref: str | None = None):
    """Counts every call made in this thread until the block ends, and logs them with `ref`
    (e.g. "chat:<message id>") unless a call gives its own. Yields the Tally."""
    tally = Tally(ref)
    token = _tally.set(tally)
    try:
        yield tally
    finally:
        _tally.reset(token)


class Usage:
    """Times one call and logs it, whether it succeeds or fails. `saved` is done when the row is."""

    def __init__(self, purpose: str, model: str, location: str, prompt_version: str | None, ref: str | None):
        self.purpose, self.model, self.location = purpose, model, location
        self.tally = _tally.get()
        self.prompt_version, self.ref = prompt_version, ref or (self.tally.ref if self.tally else None)
        self.input_tokens = self.output_tokens = self.cached_tokens = 0
        self.counted = False
        self.cost: float | None = None
        self.saved: Future[bool] | None = None

    def count(self, input_tokens: int | None, output_tokens: int | None = 0, cached_tokens: int | None = 0) -> None:
        self.input_tokens += int(input_tokens or 0)
        self.output_tokens += int(output_tokens or 0)
        self.cached_tokens += int(cached_tokens or 0)
        self.counted = True

    def __enter__(self) -> "Usage":
        self._start = time.monotonic()
        return self

    def __exit__(self, _type, err, _tb) -> None:
        if self.counted:
            self.cost = cost_usd(self.model, self.input_tokens, self.output_tokens, self.cached_tokens, self.location)
        if self.tally:
            self.tally.add(self)
        self.saved = _writer.submit(_save, {
            "service": "knowledge",
            "purpose": self.purpose,
            "model": self.model,
            "prompt_version": self.prompt_version,
            "input_tokens": self.input_tokens if self.counted else None,
            "output_tokens": self.output_tokens if self.counted else None,
            "cost_usd": self.cost,
            "latency_ms": round((time.monotonic() - self._start) * 1000),
            "ok": err is None,
            "error": str(err)[:500] if err else None,
            "ref": self.ref,
        })


# Seconds one call may take before it fails; without a limit a stalled call holds its thread for good.
TIMEOUTS = {"ocr": 120, "understand": 15, "followup": 15, "rerank": 25, "check-citations": 40, "embed": 60, "embed-question": 15}
TIMEOUT_SECONDS = 60
RETRY_AFTER_SECONDS = 2.0
_BUSY = (429, 503)


def _timeout_ms(purpose: str) -> int:
    return TIMEOUTS.get(purpose, TIMEOUT_SECONDS) * 1000


def _once_more_if_busy(call):
    """Makes the call; if Gemini says it is over its quota or overloaded, once more after a moment."""
    try:
        return call()
    except Exception as err:  # noqa: BLE001
        if getattr(err, "code", None) not in _BUSY:
            raise
        time.sleep(RETRY_AFTER_SECONDS)
        return call()


def _with_timeout(config, purpose: str):
    from google.genai import types
    config = config or types.GenerateContentConfig()
    if config.http_options:  # the caller set its own
        return config
    return config.model_copy(update={"http_options": types.HttpOptions(timeout=_timeout_ms(purpose))})


def generate(contents, *, purpose: str, model: str, config=None, prompt_version: str | None = None, ref: str | None = None):
    """One Gemini text call. Returns (response, usage). `ref` says what it was for (never a phone number)."""
    with Usage(purpose, model, vertex_location(), prompt_version, ref) as usage:
        config = _with_timeout(config, purpose)
        response = _once_more_if_busy(lambda: _client(False).models.generate_content(model=model, contents=contents, config=config))
        meta = response.usage_metadata
        if meta:
            usage.count(
                (meta.prompt_token_count or 0) + (meta.tool_use_prompt_token_count or 0),
                (meta.candidates_token_count or 0) + (meta.thoughts_token_count or 0),  # reasoning is billed as output
                meta.cached_content_token_count,
            )
    return response, usage


EMBED_PARALLEL = 4  # requests at once; gemini-embedding-001 on Vertex takes one text per request


def embed(texts: list[str], *, purpose: str, task_type: str, dims: int | None = None, ref: str | None = None) -> tuple[list[list[float]], Usage]:
    """Vectors for the texts, in order, logged as one row. task_type: RETRIEVAL_DOCUMENT or RETRIEVAL_QUERY."""
    config: dict = {"task_type": task_type, "http_options": {"timeout": _timeout_ms(purpose)}}
    if dims:
        config["output_dimensionality"] = dims

    def one(text: str):
        return _once_more_if_busy(lambda: _client(True).models.embed_content(model=EMBED_MODEL, contents=text, config=config)).embeddings[0]

    with Usage(purpose, EMBED_MODEL, embedding_location(), None, ref) as usage:
        if len(texts) > 1:
            with ThreadPoolExecutor(max_workers=EMBED_PARALLEL, thread_name_prefix="embed") as pool:
                items = list(pool.map(one, texts))
        else:
            items = [one(text) for text in texts]
        for item in items:
            if item.statistics and item.statistics.token_count is not None:
                usage.count(item.statistics.token_count)
    return [list(item.values) for item in items], usage
