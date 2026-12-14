"""Model routing: which of the user's LLM configs each AI job tries, in what order, and when it moves on."""
from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import LlmConfig, LlmRouting, LlmStatus, User
from . import llm_catalog, llm_client
from .llm_client import BAD, DAILY, ERROR, RATE, TIMEOUT, LlmError, Target

JOBS = [
    {"key": "plan", "label": "Plan from a description", "sub": "Create with AI", "kind": "chat",
     "needs": "Writes a whole plan as structured data. Needs long answers in JSON and room for your text plus what it read, about 40k tokens."},
    {"key": "read", "label": "Read sources", "sub": "Pages, PDFs, playlists", "kind": "chat",
     "needs": "Summarises pages the agent opens. Input size varies a lot: a playlist is small, a full course sheet can pass 100k tokens."},
    {"key": "quick", "label": "Quick replies", "sub": "Revision cards, short answers", "kind": "chat",
     "needs": "Many small, fast requests. Spreading them keeps any one key from hitting its per-minute limit."},
    {"key": "embed", "label": "Search my notes", "sub": "Embeddings and rerank", "kind": "rerank",
     "needs": "Coming later: finds the right notes for a revision card. Only embedding or rerank models fit here."},
]
JOB_KEYS = [j["key"] for j in JOBS]
CONDS = [RATE, DAILY, TIMEOUT, ERROR, BAD]
STRATEGIES = ("order", "spread", "size")
FINALS = ("pause", "retry", "stop")
THRESHOLDS = ("8", "32", "100")
# Default order of providers for writing jobs: Groq first, then Gemini's long context, then OpenRouter.
_PREF = {"groq": 0, "gemini": 1, "openrouter": 2, "nvidia": 3, "cohere": 4}


def _node(cid: uuid.UUID | str, bad: bool = False, share: int = 50) -> dict:
    return {"config_id": str(cid), "conds": {RATE: True, DAILY: True, TIMEOUT: True, ERROR: True, BAD: bad}, "share": share}


def kind_of(cfg: LlmConfig) -> str:
    k = llm_catalog.spec(cfg.provider, cfg.model, cfg.extras).get("kind", "chat")
    return "rerank" if k in ("rerank", "embed") else "chat"


def default_flows(configs: list[LlmConfig]) -> dict[str, dict]:
    chat = sorted([c for c in configs if kind_of(c) == "chat"],
                  key=lambda c: (_PREF.get(c.provider, 9), "20b" in c.model, "lite" in c.model.lower(), c.created_at or datetime.min))
    quick = sorted(chat, key=lambda c: (_PREF.get(c.provider, 9), "20b" not in c.model and "lite" not in c.model.lower()))
    rerank = [c for c in configs if kind_of(c) == "rerank"]
    out = {}
    for job, lane, final in (("plan", chat, "pause"), ("read", chat, "pause"), ("quick", quick, "retry"), ("embed", rerank, "stop")):
        # Gemini's long context makes it the right model to retry a malformed plan on.
        out[job] = {"strategy": "order", "final": final, "threshold": "32",
                    "lanes": [[_node(c.id, bad=(job == "plan" and c.provider == "gemini")) for c in lane]]}
    return out


def clean_flow(flow: dict, configs: dict[str, LlmConfig], job: str) -> dict:
    """Drop configs that no longer exist or can't do this job; fix shapes from older saves."""
    want = next(j["kind"] for j in JOBS if j["key"] == job)
    strategy = flow.get("strategy") if flow.get("strategy") in STRATEGIES else "order"
    lanes = []
    for lane in (flow.get("lanes") or [[]])[:2]:
        nodes, seen = [], set()
        for n in lane or []:
            cid = str(n.get("config_id", ""))
            cfg = configs.get(cid)
            if not cfg or cid in seen or kind_of(cfg) != want:
                continue
            seen.add(cid)
            conds = {c: bool((n.get("conds") or {}).get(c, c != BAD)) for c in CONDS}
            nodes.append({"config_id": cid, "conds": conds, "share": max(0, min(100, int(n.get("share") or 0)))})
        lanes.append(nodes)
    lanes = lanes[:2] if strategy == "size" else lanes[:1]
    while strategy == "size" and len(lanes) < 2:
        lanes.append([])
    return {"strategy": strategy, "final": flow.get("final") if flow.get("final") in FINALS else "pause",
            "threshold": str(flow.get("threshold")) if str(flow.get("threshold")) in THRESHOLDS else "32", "lanes": lanes or [[]]}


def problems(flow: dict) -> list[str]:
    out = []
    if any(not lane for lane in flow["lanes"]):
        out.append("A path has no model, so some jobs will fail.")
    if flow["strategy"] == "spread":
        total = sum(n["share"] for n in flow["lanes"][0])
        if flow["lanes"][0] and total != 100:
            out.append(f"Shares add up to {total}%. They are scaled to 100% when saved.")
    return out


def normalise_shares(flow: dict) -> dict:
    if flow["strategy"] == "spread" and flow["lanes"][0]:
        lane = flow["lanes"][0]
        total = sum(n["share"] for n in lane) or len(lane)
        shares = [round((n["share"] or (total / len(lane))) * 100 / total) for n in lane]
        shares[0] += 100 - sum(shares)
        for n, s in zip(lane, shares, strict=True):
            n["share"] = s
    return flow


async def load(session: AsyncSession, user: User) -> tuple[dict[str, dict], dict[str, LlmConfig], bool]:
    """(flows for every job, configs by id, whether the user has saved their own routing)."""
    configs = list(await session.scalars(select(LlmConfig).where(LlmConfig.user_id == user.id).order_by(LlmConfig.created_at)))
    by_id = {str(c.id): c for c in configs}
    saved = await session.get(LlmRouting, user.id)
    defaults = default_flows(configs)
    flows = {}
    for job in JOB_KEYS:
        f = (saved.flows or {}).get(job) if saved else None
        flows[job] = clean_flow(f, by_id, job) if f else clean_flow(defaults[job], by_id, job)
    return flows, by_id, bool(saved and saved.flows)


# ---------- running a job ----------
class AllFailed(Exception):
    """Every model the flow allows was tried, skipped or out of requests."""

    def __init__(self, job: str, final: str, attempts: list[dict], last: LlmError | None):
        super().__init__(last.message if last else "No model is set up for this job")
        self.job, self.final, self.attempts, self.last = job, final, attempts, last

    @property
    def out_of_requests(self) -> bool:
        return bool(self.attempts) and all(a["outcome"] in (DAILY, "skipped") for a in self.attempts)


@dataclass
class Reply:
    text: str
    data: dict
    target: Target
    attempts: list[dict] = field(default_factory=list)


# Smooth weighted round-robin state for "spread", per user and job. Lives in memory: it only has to even out load.
_SPREAD: dict[tuple[str, str], dict[str, float]] = {}


def _spread_order(key: tuple[str, str], lane: list[dict]) -> list[dict]:
    cur = _SPREAD.setdefault(key, {})
    total = sum(max(n["share"], 1) for n in lane)
    for n in lane:
        cur[n["config_id"]] = cur.get(n["config_id"], 0) + max(n["share"], 1)
    pick = max(lane, key=lambda n: cur[n["config_id"]])
    cur[pick["config_id"]] -= total
    return [pick] + sorted([n for n in lane if n is not pick], key=lambda n: -n["share"])


def pick_lane(flow: dict, input_chars: int) -> list[dict]:
    if flow["strategy"] == "size":
        long_input = input_chars / 4 > int(flow["threshold"]) * 1000
        return flow["lanes"][0] if long_input else flow["lanes"][1]
    return flow["lanes"][0]


Event = Callable[[dict], Awaitable[None]]


class Router:
    """Runs one AI job through the user's routing, recording usage and telling the caller when it switches model."""

    def __init__(self, session: AsyncSession, user: User, on_event: Event | None = None):
        self.session, self.user, self.on_event = session, user, on_event
        self.flows: dict[str, dict] = {}
        self.configs: dict[str, LlmConfig] = {}
        self.requests = 0

    async def setup(self) -> Router:
        self.flows, self.configs, _ = await load(self.session, self.user)
        return self

    def chain(self, job: str) -> list[Target]:
        """The models a job would try, in order (no requests made)."""
        flow = self.flows[job]
        nodes = [n for lane in flow["lanes"] for n in lane]
        out, seen = [], set()
        for n in nodes:
            if n["config_id"] in seen:
                continue
            seen.add(n["config_id"])
            cfg = self.configs.get(n["config_id"])
            if cfg:
                out.append(llm_client.target(cfg))
        return out

    async def _emit(self, e: dict) -> None:
        if self.on_event:
            await self.on_event(e)

    async def call(self, job: str, messages: list[dict], *, json_mode: bool = True, max_tokens: int = 4096,
                   validate: Callable[[dict], dict] | None = None, timeout: float = 30) -> Reply:
        flow = self.flows[job]
        input_chars = sum(len(m.get("content") or "") for m in messages)
        lane = pick_lane(flow, input_chars)
        if flow["strategy"] == "spread":
            lane = _spread_order((str(self.user.id), job), lane)
        attempts: list[dict] = []
        last: LlmError | None = None
        prev: Target | None = None
        for i, node in enumerate(lane):
            cfg = self.configs.get(node["config_id"])
            if cfg is None:
                continue
            st = await self.session.get(LlmStatus, cfg.id)
            t = llm_client.target(cfg, st)
            if st is not None:
                llm_client.roll(st, t.provider)
            until = llm_client.blocked_until(st)
            if until:
                attempts.append({"config_id": str(cfg.id), "model": t.display, "outcome": "skipped", "until": until.isoformat(),
                                 "message": f"Out until {until.isoformat()}"})
                continue
            if prev is not None and attempts and attempts[-1]["outcome"] != "skipped":
                await self._emit({"type": "switch", "from": prev.display, "to": t.display, "reason": attempts[-1]["outcome"],
                                  "message": attempts[-1]["message"]})
            started = datetime.now(UTC)
            try:
                self.requests += 1
                await self._emit({"type": "request", "model": t.display, "color": t.color})
                text = await llm_client.chat(t, messages, json_mode=json_mode, max_tokens=max_tokens, timeout=timeout)
                data = llm_client.parse_json(text) if json_mode else {}
                if validate is not None:
                    data = validate(data)
                await llm_client.record(self.session, t, "ok")
                attempts.append({"config_id": str(cfg.id), "model": t.display, "outcome": "ok",
                                 "ms": int((datetime.now(UTC) - started).total_seconds() * 1000), "message": ""})
                return Reply(text, data, t, attempts)
            except LlmError as e:
                await llm_client.record(self.session, t, e.reason if e.reason in (RATE, DAILY) else "counted", e)
                attempts.append({"config_id": str(cfg.id), "model": t.display, "outcome": e.reason, "message": e.message,
                                 "ms": int((datetime.now(UTC) - started).total_seconds() * 1000)})
                last, prev = e, t
                move_on = node["conds"].get(e.reason, True) and i < len(lane) - 1
                if not move_on:
                    break
        raise AllFailed(job, flow["final"], attempts, last)
