import json
import uuid
from datetime import date, timedelta
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import delete, func, select

from ..auth import CurrentUser, Session
from ..deps import owned_plan
from ..models import Card, DayLog, Item, Plan, SpecialPeriod, Track
from ..schemas import (
    ExportItem,
    HeatDay,
    PlanExport,
    PlanIn,
    PlanOut,
    Summary,
    TrackStat,
)

router = APIRouter(prefix="/api/plans", tags=["plans"])
STARTER = Path(__file__).resolve().parent.parent / "starter_plans"


def daily_target(plan: Plan, day: date) -> tuple[int, bool]:
    for p in plan.periods:
        if p.start <= day <= p.end:
            return p.minutes, True
    return (plan.weekend_minutes if day.weekday() >= 5 else plan.weekday_minutes), False


def _apply(plan: Plan, body: PlanIn) -> None:
    plan.name, plan.start, plan.target = body.name, body.start, body.target
    plan.weekday_minutes, plan.weekend_minutes, plan.gaps = body.weekday_minutes, body.weekend_minutes, body.gaps

    # Tracks keep their ids (items and logs point at them); missing ones are removed.
    existing = {t.id: t for t in plan.tracks}
    tracks = []
    for i, t in enumerate(body.tracks):
        tr = existing.get(t.id) if t.id else None
        if tr is None:
            tr = Track()
        tr.name, tr.color, tr.target_hours, tr.position = t.name, t.color, t.target_hours, i
        tracks.append(tr)
    plan.tracks = tracks
    plan.periods = [SpecialPeriod(label=p.label, start=p.start, end=p.end, minutes=p.minutes) for p in body.periods]


async def _create(session, user, body: PlanIn, items: list[ExportItem] = ()) -> Plan:
    plan = Plan(user_id=user.id, name=body.name, start=body.start, target=body.target, tracks=[], periods=[])
    _apply(plan, body)
    session.add(plan)
    await session.flush()
    by_name = {t.name.lower(): t.id for t in plan.tracks}
    session.add_all(
        Item(plan_id=plan.id, track_id=by_name.get(i.track.lower()), group=i.group, title=i.title,
             due=i.due, done=i.done, done_at=date.today() if i.done else None, position=n)
        for n, i in enumerate(items)
    )
    await session.commit()
    await session.refresh(plan)
    return plan


@router.get("", response_model=list[PlanOut])
async def list_plans(user: CurrentUser, session: Session):
    rows = await session.scalars(select(Plan).where(Plan.user_id == user.id).order_by(Plan.created_at))
    return rows.all()


@router.post("", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
async def create_plan(body: PlanIn, user: CurrentUser, session: Session):
    return await _create(session, user, body)


@router.get("/starters")
async def list_starters():
    return [{"key": p.stem, "name": json.loads(p.read_text())["plan"]["name"]} for p in sorted(STARTER.glob("*.json"))]


@router.post("/starters/{key}", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
async def create_from_starter(key: str, user: CurrentUser, session: Session, start: date | None = None):
    path = STARTER / f"{Path(key).name}.json"
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Starter plan not found")
    data = PlanExport.model_validate_json(path.read_text())
    if start:  # shift every date so the plan begins on `start`
        shift = start - data.plan.start
        data.plan.start, data.plan.target = start, data.plan.target + shift
        for p in data.plan.periods:
            p.start, p.end = p.start + shift, p.end + shift
        for i in data.items:
            i.due = i.due + shift if i.due else None
    return await _create(session, user, data.plan, data.items)


@router.post("/import", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
async def import_plan(body: PlanExport, user: CurrentUser, session: Session):
    return await _create(session, user, body.plan, body.items)


@router.get("/{plan_id}", response_model=PlanOut)
async def get_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    return await owned_plan(session, plan_id, user)


@router.put("/{plan_id}", response_model=PlanOut)
async def update_plan(plan_id: uuid.UUID, body: PlanIn, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    _apply(plan, body)
    await session.commit()
    await session.refresh(plan)
    return plan


@router.delete("/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    for model in (Item, Card, DayLog):
        await session.execute(delete(model).where(model.plan_id == plan.id))
    await session.delete(plan)
    await session.commit()


@router.get("/{plan_id}/export", response_model=PlanExport)
async def export_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    names = {t.id: t.name for t in plan.tracks}
    items = (await session.scalars(select(Item).where(Item.plan_id == plan.id).order_by(Item.position))).all()
    return PlanExport(
        plan=PlanIn(
            name=plan.name, start=plan.start, target=plan.target, weekday_minutes=plan.weekday_minutes,
            weekend_minutes=plan.weekend_minutes, gaps=plan.gaps,
            tracks=[{"name": t.name, "color": t.color, "target_hours": t.target_hours} for t in plan.tracks],
            periods=[{"label": p.label, "start": p.start, "end": p.end, "minutes": p.minutes} for p in plan.periods],
        ),
        items=[ExportItem(title=i.title, track=names.get(i.track_id, ""), group=i.group, due=i.due, done=i.done)
               for i in items],
    )


@router.get("/{plan_id}/summary", response_model=Summary)
async def summary(plan_id: uuid.UUID, user: CurrentUser, session: Session,
                  today: date | None = Query(default=None, description="Client's local date")):
    plan = await owned_plan(session, plan_id, user)
    today = today or date.today()

    logs = (await session.scalars(select(DayLog).where(DayLog.plan_id == plan.id))).all()
    items = (await session.scalars(select(Item).where(Item.plan_id == plan.id))).all()
    cards_due = await session.scalar(
        select(func.count()).select_from(Card).where(Card.plan_id == plan.id, Card.next_review <= today)
    )

    per_day = {l.day: sum(l.minutes.values()) for l in logs}
    per_track: dict[str, int] = {}
    for l in logs:
        for tid, m in l.minutes.items():
            per_track[tid] = per_track.get(tid, 0) + m

    heat, d = [], plan.start
    while d <= plan.target:
        tgt, special = daily_target(plan, d)
        heat.append(HeatDay(day=d, minutes=per_day.get(d, 0), target=tgt, special=special))
        d += timedelta(days=1)

    streak, d = 0, today if per_day.get(today) else today - timedelta(days=1)
    while d >= plan.start and per_day.get(d):
        streak, d = streak + 1, d - timedelta(days=1)

    tracks = []
    for t in plan.tracks:
        ti = [i for i in items if i.track_id == t.id]
        tracks.append(TrackStat(
            track_id=t.id, name=t.name, color=t.color, hours=round(per_track.get(str(t.id), 0) / 60, 1),
            target_hours=t.target_hours, items_done=sum(i.done for i in ti), items_total=len(ti),
            overdue=sum(1 for i in ti if not i.done and i.due and i.due < today),
        ))

    total = (plan.target - plan.start).days + 1
    return Summary(
        today=today, plan_day=min(max((today - plan.start).days + 1, 0), total), total_days=total,
        days_left=max((plan.target - today).days, 0), hours_logged=round(sum(per_day.values()) / 60, 1),
        hours_target=sum(t.target_hours for t in plan.tracks), items_done=sum(i.done for i in items),
        items_total=len(items), streak=streak, cards_due=cards_due or 0, heat=heat, tracks=tracks,
    )
