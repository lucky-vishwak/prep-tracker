import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..deps import CurrentUser, Session, owned_llm
from ..models import LlmConfig, LlmRouting, LlmStatus
from ..schemas.llm import LlmIn, LlmOutFull, LlmState, LlmUsage, RoutingIn
from ..security import encrypt
from ..services import llm_catalog, llm_client, routing

router = APIRouter(prefix="/api/llm", tags=["llm"])


def _out(c: LlmConfig, st: LlmStatus | None) -> LlmOutFull:
    t = llm_client.target(c, st)
    if st is not None:
        llm_client.roll(st, c.provider)
    limit, per = llm_client.limit_of(t)
    return LlmOutFull(
        id=c.id, name=c.name, provider=c.provider, model=c.model, extras=c.extras, key_last4=c.key_last4,
        limit=llm_catalog.limit_for(c.provider, c.extras), created_at=c.created_at,
        display=t.display, color=t.color, kind=routing.kind_of(c), ctx=t.spec.get("ctx", 128), speed=t.spec.get("speed", ""),
        status=LlmState(state=st.test_state if st else "untested", note=st.test_note if st else "", tested_at=st.tested_at if st else None),
        usage=LlmUsage(used=st.used if st else 0, limit=limit, per=per, rpm=t.spec.get("rpm", 0), reset=llm_client.next_reset(c.provider),
                       out_until=llm_client.blocked_until(st)),
    )


def _clean(body: LlmIn) -> dict[str, str]:
    try:
        return llm_catalog.validate(body.provider, body.model, body.extras)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


@router.get("/providers")
async def providers():
    return llm_catalog.PROVIDERS


@router.get("/configs", response_model=list[LlmOutFull])
async def list_configs(user: CurrentUser, session: Session):
    rows = list(await session.scalars(select(LlmConfig).where(LlmConfig.user_id == user.id).order_by(LlmConfig.created_at)))
    ids = [c.id for c in rows]
    st = {s.config_id: s for s in await session.scalars(select(LlmStatus).where(LlmStatus.config_id.in_(ids)))} if rows else {}
    out = [_out(c, st.get(c.id)) for c in rows]
    await session.rollback()  # roll() only adjusts the view; counts are saved when requests are made
    return out


@router.post("/configs", response_model=LlmOutFull, status_code=status.HTTP_201_CREATED)
async def create_config(body: LlmIn, user: CurrentUser, session: Session):
    extras = _clean(body)
    key = body.api_key.strip()
    if len(key) < 8:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Paste the full API key")
    cfg = LlmConfig(user_id=user.id, name=body.name.strip(), provider=body.provider, model=body.model, extras=extras,
                    key_cipher=encrypt(key), key_last4=key[-4:])
    session.add(cfg)
    await session.commit()
    await session.refresh(cfg)
    return _out(cfg, None)


@router.put("/configs/{config_id}", response_model=LlmOutFull)
async def update_config(config_id: uuid.UUID, body: LlmIn, user: CurrentUser, session: Session):
    cfg = await owned_llm(session, config_id, user)
    cfg.extras = _clean(body)
    changed = (cfg.provider, cfg.model) != (body.provider, body.model)
    cfg.name, cfg.provider, cfg.model = body.name.strip(), body.provider, body.model
    if key := body.api_key.strip():
        cfg.key_cipher, cfg.key_last4 = encrypt(key), key[-4:]
        changed = True
    st = await session.get(LlmStatus, cfg.id)
    if st is not None and changed:
        st.test_state, st.test_note, st.resolved_model = "untested", "", ""
    await session.commit()
    await session.refresh(cfg)
    return _out(cfg, st)


@router.delete("/configs/{config_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_config(config_id: uuid.UUID, user: CurrentUser, session: Session):
    cfg = await owned_llm(session, config_id, user)
    st = await session.get(LlmStatus, cfg.id)
    if st is not None:
        await session.delete(st)
        await session.flush()  # status row first: the unit of work doesn't order unrelated deletes
    await session.delete(cfg)
    await session.commit()


@router.post("/configs/{config_id}/test", response_model=LlmOutFull)
async def test_config(config_id: uuid.UUID, user: CurrentUser, session: Session):
    """Check the key works (one small request) and find the model's current API id."""
    cfg = await owned_llm(session, config_id, user)
    st = await llm_client.status_of(session, cfg.id)
    t = llm_client.target(cfg, st)
    t.resolved = ""
    state, note, resolved, _ = await llm_client.test(t)
    st.test_state, st.test_note, st.tested_at, st.resolved_model = state, note, datetime.now(UTC), resolved
    llm_client.roll(st, cfg.provider)
    if t.spec.get("kind") == "chat" and state != "failed":
        st.used = (st.used or 0) + 1
    if note.endswith("daily limit reached"):
        st.limited_until = llm_client.next_reset(cfg.provider)
    await session.commit()
    return _out(cfg, st)


# ---------- routing ----------
def _routing_out(flows: dict, configs: dict, saved: bool) -> dict:
    return {"jobs": routing.JOBS, "flows": flows, "saved": saved,
            "problems": {j: routing.problems(f) for j, f in flows.items()},
            "defaults": {j: routing.clean_flow(f, configs, j) for j, f in routing.default_flows(list(configs.values())).items()}}


@router.get("/routing")
async def get_routing(user: CurrentUser, session: Session):
    flows, configs, saved = await routing.load(session, user)
    return _routing_out(flows, configs, saved)


@router.put("/routing")
async def put_routing(body: RoutingIn, user: CurrentUser, session: Session):
    _, configs, _ = await routing.load(session, user)
    flows = {}
    for job in routing.JOB_KEYS:
        f = body.flows.get(job)
        if f is None:
            continue
        flows[job] = routing.normalise_shares(routing.clean_flow(f.model_dump(), configs, job))
    row = await session.get(LlmRouting, user.id)
    if row is None:
        row = LlmRouting(user_id=user.id, flows=flows)
        session.add(row)
    else:
        row.flows = dict(row.flows or {}) | flows
    await session.commit()
    flows, configs, saved = await routing.load(session, user)
    return _routing_out(flows, configs, saved)


@router.post("/routing/test")
async def test_routing(job: str, user: CurrentUser, session: Session):
    """Send one tiny request through a job's flow. Costs one request per model tried."""
    if job not in routing.JOB_KEYS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown job")
    if job == "embed":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Search my notes isn't available yet, so its flow can't be tested.")
    r = await routing.Router(session, user).setup()
    started = datetime.now(UTC)
    try:
        reply = await r.call(job, [{"role": "user", "content": 'Reply with {"ok": true}'}], max_tokens=20, timeout=25)
        attempts, ok = reply.attempts, True
    except routing.AllFailed as e:
        attempts, ok = e.attempts, False
    return {"ok": ok, "attempts": attempts, "requests": r.requests, "seconds": round((datetime.now(UTC) - started).total_seconds(), 1)}
