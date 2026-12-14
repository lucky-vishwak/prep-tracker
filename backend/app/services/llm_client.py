"""Calls the user's own LLM keys. One `chat` for every provider, with failures sorted into the reasons routing acts on."""
from __future__ import annotations

import json
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import LlmConfig, LlmStatus
from ..security import decrypt
from . import llm_catalog

# Tests swap this for an httpx.MockTransport.
TRANSPORT: httpx.AsyncBaseTransport | None = None

log = logging.getLogger(__name__)

CHAT_URL = {
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "nvidia": "https://integrate.api.nvidia.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "cohere": "https://api.cohere.com",
}

# Why a request failed, in the words routing uses for "Next when".
RATE, DAILY, TIMEOUT, ERROR, BAD = "rate", "daily", "timeout", "error", "bad"
_DAILY_WORDS = re.compile(r"per day|per-day|daily|\bRPD\b|TPD|quota|free-models-per-day|exceeded your current|billing|monthly", re.I)


def http(timeout: float = 30) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=timeout, transport=TRANSPORT, follow_redirects=True)


class LlmError(Exception):
    def __init__(self, reason: str, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.reason, self.message, self.retry_after = reason, message, retry_after


@dataclass
class Target:
    """An LLM config ready to call."""

    id: uuid.UUID
    name: str
    provider: str
    model: str
    extras: dict[str, str]
    api_key: str = field(repr=False)
    spec: dict
    resolved: str = ""

    @property
    def display(self) -> str:
        return llm_catalog.display_name(self.provider, self.model)

    @property
    def api_model(self) -> str:
        return self.resolved or self.spec["id"]

    @property
    def color(self) -> str:
        return llm_catalog.BY_KEY[self.provider]["color"]


def target(cfg: LlmConfig, status: LlmStatus | None = None) -> Target:
    return Target(id=cfg.id, name=cfg.name, provider=cfg.provider, model=cfg.model, extras=dict(cfg.extras or {}),
                  api_key=decrypt(cfg.key_cipher), spec=llm_catalog.spec(cfg.provider, cfg.model, cfg.extras),
                  resolved=status.resolved_model if status else "")


# ---------- limits and resets ----------
def _local(provider: str, now: datetime) -> datetime:
    return now.astimezone(ZoneInfo("America/Los_Angeles")) if llm_catalog.RESET.get(provider) == "pacific" else now.astimezone(UTC)


def period(provider: str, now: datetime | None = None) -> str:
    """The provider day (or month) a request counts toward."""
    t = _local(provider, now or datetime.now(UTC))
    return t.strftime("%Y-%m") if llm_catalog.RESET.get(provider) == "month" else t.strftime("%Y-%m-%d")


def next_reset(provider: str, now: datetime | None = None) -> datetime:
    t = _local(provider, now or datetime.now(UTC))
    if llm_catalog.RESET.get(provider) == "month":
        first = (t.replace(day=1) + timedelta(days=32)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        return first.astimezone(UTC)
    return (t + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)


def limit_of(t: Target) -> tuple[int, str]:
    """(free requests per period, 'today' or 'this month'); 0 means no fixed limit."""
    if t.spec.get("monthly"):
        return t.spec["monthly"], "this month"
    return t.spec.get("daily", 0), "today"


def _aware(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=UTC) if d is not None and d.tzinfo is None else d


async def status_of(session: AsyncSession, config_id: uuid.UUID) -> LlmStatus:
    st = await session.get(LlmStatus, config_id)
    if st is None:
        st = LlmStatus(config_id=config_id, used=0, usage_period="", test_state="untested", test_note="", last_error="", resolved_model="")
        session.add(st)
    return st


def roll(st: LlmStatus, provider: str, now: datetime | None = None) -> LlmStatus:
    """Start a new count when the provider's day (or month) has turned."""
    now = now or datetime.now(UTC)
    p = period(provider, now)
    if st.usage_period != p:
        st.usage_period, st.used = p, 0
        if _aware(st.limited_until) and _aware(st.limited_until) <= now:
            st.limited_until = None
    if _aware(st.limited_until) and _aware(st.limited_until) <= now:
        st.limited_until = None
    return st


def blocked_until(st: LlmStatus | None, now: datetime | None = None) -> datetime | None:
    if st is None:
        return None
    until = _aware(st.limited_until)
    return until if until and until > (now or datetime.now(UTC)) else None


async def record(session: AsyncSession, t: Target, outcome: str, err: LlmError | None = None) -> LlmStatus:
    """Count one request against the key and note any limit it hit."""
    now = datetime.now(UTC)
    st = roll(await status_of(session, t.id), t.provider, now)
    if outcome != RATE:
        st.used = (st.used or 0) + 1
    limit, _ = limit_of(t)
    if outcome == DAILY or (limit and st.used >= limit):
        st.limited_until = next_reset(t.provider, now)
    elif outcome == RATE:
        st.limited_until = now + timedelta(seconds=min(max(err.retry_after or 20, 5), 120) if err else 20)
    st.last_error = (err.message[:300] if err else "")
    await session.commit()
    return st


# ---------- calls ----------
def _headers(t: Target) -> dict[str, str]:
    if t.provider == "cohere":
        return {"Authorization": f"Bearer {t.api_key}", "Content-Type": "application/json"}
    h = {"Authorization": f"Bearer {t.api_key}", "Content-Type": "application/json"}
    if t.provider == "openrouter":
        h |= {"HTTP-Referer": "https://prep-tracker.app", "X-Title": "Prep tracker"}
    return h


def _retry_after(r: httpx.Response) -> float | None:
    for k in ("retry-after", "x-ratelimit-reset-requests", "x-ratelimit-reset"):
        v = r.headers.get(k)
        if not v:
            continue
        m = re.match(r"^\s*([\d.]+)\s*(ms|s|m)?", v)
        if m:
            n = float(m.group(1))
            return n / 1000 if m.group(2) == "ms" else n * 60 if m.group(2) == "m" else n
    return None


def _message(j) -> str:
    """The human message in a provider's error body, whatever its shape: {"error": {"message"}}, {"message"},
    {"detail"}, a plain string, or (Gemini's OpenAI-compatible endpoint) a list of those."""
    if isinstance(j, list):
        return next((m for m in map(_message, j) if m), "")
    if isinstance(j, dict):
        for k in ("error", "message", "detail", "msg"):
            if j.get(k):
                return _message(j[k])
        return ""
    return str(j) if j is not None else ""


def _fail(r: httpx.Response) -> LlmError:
    body = r.text[:600]
    try:
        body = (_message(r.json()) or body)[:600]
    except ValueError:
        pass
    if r.status_code == 429 or (r.status_code == 403 and _DAILY_WORDS.search(body)):
        reason = DAILY if _DAILY_WORDS.search(body) else RATE
        what = "Daily limit reached" if reason == DAILY else "Rate limited"
        return LlmError(reason, f"{what} ({r.status_code}): {body}", _retry_after(r))
    if r.status_code in (401, 403):
        return LlmError(ERROR, f"The key was refused ({r.status_code}): {body}")
    if r.status_code == 404:
        return LlmError(ERROR, f"Model not found ({r.status_code}): {body}")
    if r.status_code in (500, 502, 503, 504):
        return LlmError(ERROR, f"Busy ({r.status_code}): {body}", _retry_after(r))
    return LlmError(ERROR, f"{r.status_code}: {body}")


async def chat(t: Target, messages: list[dict], *, json_mode: bool = True, max_tokens: int = 4096, timeout: float = 30) -> str:
    """One chat completion. Returns the text; raises LlmError with a routing reason, and only LlmError:
    anything unexpected becomes an error the routing can fall back from, never a crash."""
    try:
        return await _chat(t, messages, json_mode=json_mode, max_tokens=max_tokens, timeout=timeout)
    except LlmError:
        raise
    except Exception as exc:
        log.exception("Unexpected failure calling %s", t.display)
        raise LlmError(ERROR, f"Unexpected reply from {t.display} ({type(exc).__name__})") from exc


async def _chat(t: Target, messages: list[dict], *, json_mode: bool, max_tokens: int, timeout: float) -> str:
    if t.spec.get("kind") != "chat":
        raise LlmError(ERROR, f"{t.display} can't write text")
    base = CHAT_URL[t.provider]
    if t.provider == "cohere":
        url = f"{base}/v2/chat"
        body: dict = {"model": t.api_model, "messages": messages, "max_tokens": max_tokens}
        if json_mode:
            body["response_format"] = {"type": "json_object"}
    else:
        url = f"{base}/chat/completions"
        body = {"model": t.api_model, "messages": messages, "max_tokens": max_tokens, "temperature": 0.3}
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        if t.provider == "openrouter" and t.extras.get("fallback"):
            body["models"] = [t.api_model] + [m.strip() for m in t.extras["fallback"].split(",") if m.strip()][:3]
    try:
        async with http(timeout) as c:
            r = await c.post(url, headers=_headers(t), json=body)
            if r.status_code == 400 and json_mode and "response_format" in r.text:
                body.pop("response_format", None)
                r = await c.post(url, headers=_headers(t), json=body)
    except httpx.TimeoutException as exc:
        raise LlmError(TIMEOUT, f"No answer in {int(timeout)} s") from exc
    except httpx.HTTPError as exc:
        raise LlmError(ERROR, f"Couldn't reach {t.display}: {exc}") from exc
    if r.status_code >= 400:
        raise _fail(r)
    try:
        j = r.json()
    except ValueError as exc:
        # Not an API reply at all (a proxy or captive page): an error, not the model's bad output.
        raise LlmError(ERROR, f"{t.display} didn't reply with JSON: {r.text[:120]}") from exc
    try:
        if t.provider == "cohere":
            text = "".join(p.get("text", "") for p in j["message"]["content"])
        else:
            text = j["choices"][0]["message"].get("content") or ""
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise LlmError(BAD, "The answer was empty or malformed") from exc
    if not text.strip():
        raise LlmError(BAD, "The answer was empty")
    return text


def parse_json(text: str) -> dict:
    """The JSON object in a model's answer, tolerating code fences and stray text around it."""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        v = json.loads(t)
    except ValueError:
        a, b = t.find("{"), t.rfind("}")
        if a < 0 or b <= a:
            raise LlmError(BAD, "The answer wasn't JSON") from None
        try:
            v = json.loads(t[a:b + 1])
        except ValueError as exc:
            raise LlmError(BAD, "The answer wasn't valid JSON") from exc
    if not isinstance(v, dict):
        raise LlmError(BAD, "The answer wasn't a JSON object")
    return v


async def list_models(t: Target) -> list[str]:
    """Model ids the key can use, or [] when the provider doesn't list them."""
    base = CHAT_URL[t.provider]
    url = "https://api.cohere.com/v1/models" if t.provider == "cohere" else f"{base}/models"
    async with http(20) as c:
        r = await c.get(url, headers=_headers(t))
    if r.status_code >= 400:
        raise _fail(r)
    try:
        j = r.json()
    except ValueError:
        return []
    rows = j if isinstance(j, list) else (j.get("data") or j.get("models") or []) if isinstance(j, dict) else []
    ids = [str(m.get("id") or m.get("name") or "") for m in rows if isinstance(m, dict)]
    return [i.removeprefix("models/") for i in ids if i]


def resolve(t: Target, ids: list[str]) -> str:
    """The id to call: the catalog id if the provider still has it, else the best match for the model's search words."""
    want = t.spec["id"]
    if not ids or (want and want in ids):
        return want
    find, avoid = t.spec.get("find") or [], t.spec.get("avoid") or []
    if not find:
        return want
    cands = [i for i in ids if all(f in i.lower() for f in find) and not any(a in i.lower() for a in avoid)]
    if not cands:
        return want
    latest = [c for c in cands if "latest" in c]
    return latest[0] if latest else sorted(cands, key=lambda c: (re.sub(r"\D", "", c).zfill(12), -len(c)))[-1]


async def test(t: Target) -> tuple[str, str, str, float]:
    """Try the key. Returns (state ok|limit|failed, note, resolved model id, seconds)."""
    start = time.monotonic()
    resolved = t.api_model
    listed = False  # the provider accepted the key when it listed its models
    try:
        try:
            resolved = resolve(t, await list_models(t))
            listed = True
        except LlmError as e:
            if e.reason in (RATE, DAILY):
                note = "Key works · daily limit reached" if e.reason == DAILY else "Key works · rate limited right now"
                return "limit", note, resolved, 0
            if "refused" in e.message:
                return "failed", e.message, resolved, 0
        if not resolved:
            return "failed", "Set the model ID for this config", resolved, 0
        if t.spec.get("kind") != "chat":
            return "ok", "Works", resolved, time.monotonic() - start
        t.resolved = resolved
        await chat(t, [{"role": "user", "content": 'Reply with {"ok": true}'}], max_tokens=20, timeout=25)
        return "ok", "Works", resolved, time.monotonic() - start
    except LlmError as e:
        if e.reason == DAILY:
            return "limit", "Key works · daily limit reached", resolved, 0
        if e.reason == RATE:
            return "limit", "Key works · rate limited right now", resolved, 0
        if e.reason == BAD:
            return "ok", "Works", resolved, time.monotonic() - start
        if listed and (e.reason == TIMEOUT or e.message.startswith("Busy")):
            # The provider's servers are overloaded, not the key: say so instead of "Failed".
            return "limit", "Key works · model busy right now, try again later", resolved, 0
        return "failed", e.message[:300], resolved, 0
    except Exception as exc:  # a key test reports a failure; it never takes the request down
        log.exception("Key test for %s failed unexpectedly", t.display)
        return "failed", f"Unexpected reply from {t.display} ({type(exc).__name__})", resolved, 0
