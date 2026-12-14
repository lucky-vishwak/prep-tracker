"""Day-to-day use of the active plan: board, day logs, dashboard and revision."""
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Query
from sqlalchemy import select

from ..deps import CurrentUser, Session, owned_entry, owned_item, owned_plan
from ..models import DayLog, Plan, RevisionEntry
from ..schemas.plans import (
    Board,
    BoardGroup,
    BoardNode,
    CustomDayOut,
    Dashboard,
    DoneIn,
    DueItem,
    HeatDay,
    LogIn,
    LogOut,
    TrackOut,
    TrackStat,
)
from ..schemas.revision import RevisionView, ScheduleEntry, SessionTopic, Task, UpcomingDay
from ..services import plans as svc
from ..services import revision
from ..services.board import Node, build_forest, load_items, set_done
from ..services.calendar import days, target_for

router = APIRouter(prefix="/api", tags=["progress"])
Today = Query(default=None, description="The client's local date")
NO_TRACK = ("No track", "#69727b")


def _track_lookup(plan: Plan) -> dict:
    return {t.id: (t.name, t.color) for t in plan.tracks}


def _node_out(n: Node) -> BoardNode:
    d, t = n.count()
    return BoardNode(id=n.item.id, title=n.item.title, src=n.item.src, due=n.item.due, done=n.done, ai=n.item.ai,
                     subs_done=d, subs_total=t, children=[_node_out(c) for c in n.children])


# ---------- board ----------
@router.get("/plans/{plan_id}/board", response_model=Board)
async def board(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    forest = build_forest(await load_items(session, plan.id))
    tracks = _track_lookup(plan)
    return Board(
        tracks=[TrackOut(id=t.id, name=t.name, color=t.color, target_hours=t.target_hours) for t in plan.tracks],
        groups=[BoardGroup(id=g.id, name=g.name, track_id=g.track_id, track=tracks.get(g.track_id, NO_TRACK)[0],
                           color=tracks.get(g.track_id, NO_TRACK)[1], items=[_node_out(n) for n in forest.get(g.id, [])])
                for g in plan.groups],
    )


@router.patch("/items/{item_id}", response_model=BoardNode)
async def set_item_done(item_id: uuid.UUID, body: DoneIn, user: CurrentUser, session: Session):
    """Ticking a node ticks everything under it; parents follow from their children."""
    item = await owned_item(session, item_id, user)
    roots = [r for rs in build_forest(await load_items(session, item.plan_id)).values() for r in rs]
    node = next(n for r in roots for n in (r, *r.walk()) if n.item.id == item.id)
    set_done(node, body.done)
    await session.commit()
    return _node_out(node)


# ---------- day logs ----------
@router.get("/plans/{plan_id}/logs/{day}", response_model=LogOut)
async def get_log(plan_id: uuid.UUID, day: date, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    log = await session.scalar(select(DayLog).where(DayLog.plan_id == plan.id, DayLog.day == day))
    return LogOut(day=day, minutes=log.minutes if log else {}, note=log.note if log else "", target=target_for(plan, day)[0])


@router.put("/plans/{plan_id}/logs/{day}", response_model=LogOut)
async def save_log(plan_id: uuid.UUID, day: date, body: LogIn, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    valid = {str(t.id) for t in plan.tracks}
    minutes = {k: min(int(v), 1440) for k, v in body.minutes.items() if k in valid and int(v) > 0}
    log = await session.scalar(select(DayLog).where(DayLog.plan_id == plan.id, DayLog.day == day))
    if log is None:
        log = DayLog(plan_id=plan.id, day=day)
        session.add(log)
    log.minutes, log.note = minutes, body.note.strip()
    await session.commit()
    return LogOut(day=day, minutes=log.minutes, note=log.note, target=target_for(plan, day)[0])


# ---------- dashboard ----------
@router.get("/plans/{plan_id}/dashboard", response_model=Dashboard)
async def dashboard(plan_id: uuid.UUID, user: CurrentUser, session: Session, today: date | None = Today):
    today = today or date.today()
    plan = await owned_plan(session, plan_id, user)
    card = await svc.plan_card(session, plan, user, today)
    per_track, per_day = await svc.minutes_by_track(session, plan.id)
    forest = build_forest(await load_items(session, plan.id))
    tracks = _track_lookup(plan)

    heat = [HeatDay(day=d, minutes=per_day.get(d, 0), target=target_for(plan, d)[0], special=target_for(plan, d)[1])
            for d in days(plan.start, plan.end)]
    streak, d = 0, today if per_day.get(today) else today - timedelta(days=1)
    while d >= plan.start and per_day.get(d):
        streak, d = streak + 1, d - timedelta(days=1)

    stats, due = [], []
    for t in plan.tracks:
        tops = [n for g in plan.groups if g.track_id == t.id for n in forest.get(g.id, [])]
        counts = [n.count() for n in tops]
        stats.append(TrackStat(
            id=t.id, name=t.name, color=t.color, hours=round(per_track.get(str(t.id), 0) / 60, 1), target_hours=t.target_hours,
            items_done=sum(n.done for n in tops), items_total=len(tops),
            subs_done=sum(c[0] for c in counts), subs_total=sum(c[1] for c in counts),
            overdue=sum(1 for n in tops if not n.done and n.item.due and n.item.due < today),
        ))
    for g in plan.groups:
        name, color = tracks.get(g.track_id, NO_TRACK)
        for n in forest.get(g.id, []):
            if not n.done and n.item.due:
                sd, st = n.count()
                due.append(DueItem(id=n.item.id, title=n.item.title, due=n.item.due, track=name, color=color,
                                   subs_done=sd, subs_total=st, next_sub=n.first_open()))
    due.sort(key=lambda x: x.due)

    nxt = next((c for c in plan.custom_days if c.end >= today), None)
    entries = (await session.scalars(select(RevisionEntry).where(RevisionEntry.plan_id == plan.id, RevisionEntry.day == today))).all()
    return Dashboard(
        plan=card, today=today, target_today=target_for(plan, today)[0], logged_today=per_day.get(today, 0), streak=streak,
        heat=heat, tracks=stats, due_soon=due[:5],
        next_custom=CustomDayOut(label=nxt.label, start=nxt.start, end=nxt.end, minutes=nxt.minutes) if nxt else None,
        revision_topics=sum(1 for e in entries if not e.done_on), revision_minutes=sum(e.minutes for e in entries if not e.done_on),
    )


# ---------- revision ----------
def _tasks(node: Node, pass_no: int) -> list[Task]:
    """What to do in a session: a rotating sample of up to three sub-items (problems to re-solve, parts to recall)."""
    leaves = [n for n in node.walk() if not n.children]
    if not leaves:
        return [Task(title="Recall the key ideas, then check your notes", src=node.item.src)]
    start = (pass_no * 3) % len(leaves)
    pick = (leaves[start:] + leaves[:start])[:3]
    return [Task(title=n.item.title, src=n.item.src) for n in pick]


@router.get("/plans/{plan_id}/revision", response_model=RevisionView)
async def revision_view(plan_id: uuid.UUID, user: CurrentUser, session: Session, today: date | None = Today, early: bool = False):
    """Today's set (or, with `early`, the next revision day's set) plus what's coming up."""
    today = today or date.today()
    plan = await owned_plan(session, plan_id, user)
    rows = (await session.scalars(select(RevisionEntry).where(RevisionEntry.plan_id == plan.id).order_by(RevisionEntry.day))).all()
    by_day: dict[date, list[RevisionEntry]] = {}
    for e in rows:
        by_day.setdefault(e.day, []).append(e)
    future = sorted(d for d in by_day if d > today)
    session_day = today if today in by_day and not early else (future[0] if early and future else (today if today in by_day else None))

    forest = build_forest(await load_items(session, plan.id))
    nodes = {r.item.id: (g, r) for g in plan.groups for r in forest.get(g.id, [])}
    tracks = _track_lookup(plan)
    next_of = {}
    for e in rows:
        if e.day > (session_day or today):
            next_of.setdefault(e.item_id, e.day)

    topics = []
    for e in by_day.get(session_day, []) if session_day else []:
        g, node = nodes[e.item_id]
        name, color = tracks.get(g.track_id, NO_TRACK)
        topics.append(SessionTopic(entry_id=e.id, item_id=e.item_id, title=node.item.title, src=node.item.src, track=name, color=color,
                                   kind=e.kind, pass_no=e.pass_no, minutes=e.minutes, done=e.done_on is not None,
                                   tasks=_tasks(node, e.pass_no), next_day=next_of.get(e.item_id)))
    budgets, _ = revision.day_budgets(plan, plan.revision_weekdays, svc.revision_hours(plan.tracks))
    upcoming = [
        UpcomingDay(day=d, budget=budgets.get(d, 0), minutes=sum(e.minutes for e in by_day[d]),
                    entries=[ScheduleEntry(topic=nodes[e.item_id][1].item.title, kind=e.kind, pass_no=e.pass_no, minutes=e.minutes)
                             for e in by_day[d]])
        for d in future if d != session_day
    ][:4]
    return RevisionView(today=today, session_day=session_day, is_today=session_day == today, topics=topics, upcoming=upcoming,
                        revision_days=len(by_day), weekdays=plan.revision_weekdays)


@router.patch("/revision/{entry_id}", response_model=DoneIn)
async def set_revised(entry_id: uuid.UUID, body: DoneIn, user: CurrentUser, session: Session, today: date | None = Today):
    entry = await owned_entry(session, entry_id, user)
    entry.done_on = (today or date.today()) if body.done else None
    await session.commit()
    return DoneIn(done=body.done)
