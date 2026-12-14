import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..deps import CurrentUser, Session
from ..models import AiRun, LlmConfig
from ..services import ai_planner, ai_tools, routing

router = APIRouter(prefix="/api/ai", tags=["ai"])
MAX_TEXT = 8000


class RunIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    off_links: list[str] = Field(default_factory=list)
    open_links: bool = True
    web_search: bool = True
    pace: str = Field(default="2", pattern=r"^(1|1\.5|2)$")
    today: str = ""


class AnswerIn(BaseModel):
    step: str
    action: str = Field(pattern=r"^(paste|skip)$")
    text: str = Field(default="", max_length=20000)


class RefineIn(BaseModel):
    ask: str = Field(min_length=1, max_length=500)


class RemoveIn(BaseModel):
    url: str


def _out(r: AiRun) -> dict:
    return {"id": str(r.id), "status": r.status, "input": r.input, "trace": r.trace, "result": r.result, "failure": r.failure,
            "requests": r.requests, "resume_at": r.resume_at.isoformat() if r.resume_at else None,
            "created_at": r.created_at.isoformat(), "updated_at": r.updated_at.isoformat(), "live": ai_planner.is_live(r.id)}


async def _owned(session, run_id: uuid.UUID, user) -> AiRun:
    r = await session.get(AiRun, run_id)
    if r is None or r.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Run not found")
    return r


@router.get("/kinds")
async def kinds():
    """Link kinds the compose screen shows as you type (same rules the agent uses)."""
    return [{"pattern": p, "kind": k, "note": n, "level": lv} for p, k, n, lv in ai_tools.KINDS]


@router.get("/ready")
async def ready(user: CurrentUser, session: Session):
    """Whether Create with AI can run, and the chain of models it would use."""
    r = await routing.Router(session, user).setup()
    chain = [{"name": t.display, "color": t.color, "config_id": str(t.id)} for t in r.chain("plan")]
    has_chat = any(routing.kind_of(c) == "chat" for c in r.configs.values())
    from ..services import llm_client

    left = 0
    for c in r.configs.values():
        t = llm_client.target(c)
        st = await llm_client.status_of(session, c.id)
        llm_client.roll(st, c.provider)
        limit, _ = llm_client.limit_of(t)
        if routing.kind_of(c) == "chat" and limit:
            left += max(0, limit - (st.used or 0))
    await session.rollback()
    return {"has_keys": has_chat, "chain": chain, "left_today": left}


@router.post("/runs", status_code=status.HTTP_201_CREATED)
async def start(body: RunIn, user: CurrentUser, session: Session):
    configs = list(await session.scalars(select(LlmConfig).where(LlmConfig.user_id == user.id)))
    if not any(routing.kind_of(c) == "chat" for c in configs):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Add an LLM key first: Create with AI runs on your own keys.")
    # Reuse what an earlier stopped or failed run already read, so those sources aren't read again.
    prev = await session.scalar(select(AiRun).where(AiRun.user_id == user.id).order_by(AiRun.created_at.desc()).limit(1))
    sources, facts = {}, {}
    if prev is not None:
        if ai_planner.is_live(prev.id):
            await ai_planner.stop(prev.id)
        links = set(ai_tools.links_in(body.text))
        sources = {u: s for u, s in (prev.sources or {}).items() if u in links and s.get("state") in ("ok", "warn", "fail")}
        if (prev.facts or {}).get("text") == body.text:
            facts = prev.facts
        if prev.status in ("running", "waiting", "scheduled"):
            prev.status = "stopped"
    run = AiRun(user_id=user.id, status="running", input=body.model_dump(), trace=[], sources=sources, facts=facts, result={},
                failure={}, requests=0)
    session.add(run)
    await session.commit()
    await session.refresh(run)
    ai_planner.launch(run.id)
    return _out(run)


@router.get("/runs/latest")
async def latest(user: CurrentUser, session: Session):
    r = await session.scalar(select(AiRun).where(AiRun.user_id == user.id).order_by(AiRun.created_at.desc()).limit(1))
    return _out(r) if r is not None and r.status != "done" else None


@router.get("/runs/{run_id}")
async def get_run(run_id: uuid.UUID, user: CurrentUser, session: Session):
    return _out(await _owned(session, run_id, user))


@router.post("/runs/{run_id}/answer")
async def answer(run_id: uuid.UUID, body: AnswerIn, user: CurrentUser, session: Session):
    r = await _owned(session, run_id, user)
    step = next((t for t in r.trace if t["id"] == body.step), None)
    if step is None or step.get("state") != "ask":
        raise HTTPException(status.HTTP_409_CONFLICT, "That step isn't waiting for you")
    if body.action == "paste" and not body.text.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Paste at least one line")
    url = step.get("url", "")
    r.sources = dict(r.sources) | {url: dict(r.sources.get(url) or {}) | {"answer": {"action": body.action, "text": body.text}}}
    await session.commit()
    if not ai_planner.answered(r.id):
        r.status = "running"
        await session.commit()
        ai_planner.launch(r.id)
    return _out(r)


@router.post("/runs/{run_id}/stop")
async def stop(run_id: uuid.UUID, user: CurrentUser, session: Session):
    r = await _owned(session, run_id, user)
    await ai_planner.stop(r.id)
    await session.refresh(r)
    if r.status in ("running", "waiting", "scheduled"):
        r.status = "stopped"
        await session.commit()
    return _out(r)


@router.post("/runs/{run_id}/retry")
async def retry(run_id: uuid.UUID, user: CurrentUser, session: Session):
    r = await _owned(session, run_id, user)
    if ai_planner.is_live(r.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "This run is still going")
    r.status, r.resume_at = "running", None
    await session.commit()
    ai_planner.launch(r.id)
    return _out(r)


@router.post("/runs/{run_id}/schedule")
async def schedule(run_id: uuid.UUID, user: CurrentUser, session: Session):
    """Finish automatically when the first model's limit resets."""
    r = await _owned(session, run_id, user)
    reset = (r.failure or {}).get("reset")
    if r.status != "error" or (r.failure or {}).get("kind") != "limits" or not reset:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a run that ran out of requests can wait for a reset")
    r.status, r.resume_at = "scheduled", datetime.fromisoformat(reset).astimezone(UTC)
    await session.commit()
    return _out(r)


@router.post("/runs/{run_id}/refine")
async def refine(run_id: uuid.UUID, body: RefineIn, user: CurrentUser, session: Session):
    r = await _owned(session, run_id, user)
    if r.status != "review" or not (r.result or {}).get("draft"):
        raise HTTPException(status.HTTP_409_CONFLICT, "There's no draft to change yet")
    r.status = "running"
    await session.commit()
    ai_planner.launch(r.id, refine=body.ask.strip())
    return _out(r)


@router.post("/runs/{run_id}/remove-source")
async def remove_source(run_id: uuid.UUID, body: RemoveIn, user: CurrentUser, session: Session):
    r = await _owned(session, run_id, user)
    if r.status != "review":
        raise HTTPException(status.HTTP_409_CONFLICT, "There's no draft to change yet")
    ai_planner.remove_source(r, body.url)
    await session.commit()
    return _out(r)


@router.post("/runs/{run_id}/done", status_code=status.HTTP_204_NO_CONTENT)
async def done(run_id: uuid.UUID, user: CurrentUser, session: Session):
    """The draft became a plan (or was dismissed): stop offering it."""
    r = await _owned(session, run_id, user)
    await ai_planner.stop(r.id)
    r.status = "done"
    await session.commit()
