"""Saving plan drafts, rebuilding the revision schedule, and plan read models."""
from __future__ import annotations

import json
import uuid
from datetime import date
from functools import lru_cache
from pathlib import Path

from sqlalchemy import delete, func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CustomDay, DayLog, Group, Item, Plan, RevisionEntry, Track, User
from ..schemas.plans import (
    CustomDayDraft,
    GroupDraft,
    ItemDraft,
    PlanCard,
    PlanDraft,
    TemplateCard,
    TrackDraft,
    TrackProgress,
)
from . import revision
from .board import Node, build_forest, load_items

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"


# ---------- templates ----------
@lru_cache
def _templates() -> dict[str, dict]:
    return {p.stem: json.loads(p.read_text()) for p in sorted(TEMPLATES.glob("*.json"))}


def template_cards() -> list[TemplateCard]:
    def count(items: list[ItemDraft]) -> int:
        return sum(1 + count(i.subs) for i in items)

    out = []
    for key, t in _templates().items():
        d = PlanDraft.model_validate(t["draft"])
        out.append(TemplateCard(
            key=key, name=t["name"], description=t["description"], days=(d.end - d.start).days + 1, tracks=len(d.tracks),
            items=sum(len(g.items) for g in d.groups), sub_items=sum(count(i.subs) for g in d.groups for i in g.items),
        ))
    return out


def template_draft(key: str, start: date | None) -> PlanDraft | None:
    t = _templates().get(key)
    if t is None:
        return None
    d = PlanDraft.model_validate(t["draft"])
    if start:  # shift every date so the plan begins on `start`
        shift = start - d.start
        d.start, d.end = start, d.end + shift
        for c in d.custom_days:
            c.start, c.end = c.start + shift, c.end + shift

        def move(items: list[ItemDraft]) -> None:
            for i in items:
                i.due = i.due + shift if i.due else None
                move(i.subs)

        for g in d.groups:
            move(g.items)
    return d


# ---------- revision schedule ----------
def revision_hours(tracks) -> int | None:
    t = next((t for t in tracks if "revis" in t.name.lower()), None)
    return t.target_hours if t else None


def _is_dsa(tracks, index_or_id) -> bool:
    if index_or_id is None:
        return False
    t = tracks[index_or_id] if isinstance(index_or_id, int) else next((x for x in tracks if x.id == index_or_id), None)
    return bool(t and "dsa" in t.name.lower())


def preview(draft: PlanDraft) -> revision.Result:
    def subs(i: ItemDraft) -> int:
        return sum(1 + subs(s) for s in i.subs)

    topics = [
        revision.Topic((gi, ii), i.title, i.due, revision.topic_minutes(_is_dsa(draft.tracks, g.track_index), subs(i)))
        for gi, g in enumerate(draft.groups) for ii, i in enumerate(g.items) if i.due
    ]
    return revision.build(draft, draft.revision_weekdays, topics, revision_hours(draft.tracks))


async def _revised(session: AsyncSession, plan_id: uuid.UUID) -> dict[tuple[uuid.UUID, int], date]:
    rows = await session.scalars(select(RevisionEntry).where(RevisionEntry.plan_id == plan_id, RevisionEntry.done_on.is_not(None)))
    return {(e.item_id, e.pass_no): e.done_on for e in rows}


async def reschedule(session: AsyncSession, plan: Plan, revised: dict | None = None) -> None:
    """Rebuild revision entries, keeping what was already marked revised."""
    items = await load_items(session, plan.id)
    forest = build_forest(items)
    topics = []
    for g in plan.groups:
        for node in forest.get(g.id, []):
            if node.item.due:
                topics.append(revision.Topic(node.item.id, node.item.title, node.item.due,
                                             revision.topic_minutes(_is_dsa(plan.tracks, g.track_id), node.count()[1])))
    done = revised if revised is not None else await _revised(session, plan.id)
    await session.execute(delete(RevisionEntry).where(RevisionEntry.plan_id == plan.id))
    result = revision.build(plan, plan.revision_weekdays, topics, revision_hours(plan.tracks))
    await _insert_rows(session, RevisionEntry, [
        dict(id=uuid.uuid4(), plan_id=plan.id, item_id=p.topic.key, day=day, pass_no=p.pass_no, kind=p.kind,
             minutes=p.minutes, done_on=done.get((p.topic.key, p.pass_no)))
        for day, planned in result.by_day.items() for p in planned
    ])


# ---------- drafts <-> database ----------
_ROWS_PER_INSERT = 200


async def _insert_rows(session: AsyncSession, model, rows: list[dict]) -> None:
    """Insert many rows with a few multi-row INSERT statements instead of one round trip per row.

    On Turso every statement is a network round trip. Row-by-row inserts kept a plan save's write
    transaction open for a minute from the API host, and Turso rolls back a long write transaction
    when another connection wants to write, so later rows failed their foreign keys.
    """
    for i in range(0, len(rows), _ROWS_PER_INSERT):
        await session.execute(insert(model).values(rows[i:i + _ROWS_PER_INSERT]))
async def _delete_board(session: AsyncSession, plan_id: uuid.UUID) -> None:
    """Delete revision entries, items (deepest first) and groups with plain SQL in child-to-parent order.

    Nothing here relies on ON DELETE CASCADE / SET NULL or on SQLAlchemy's flush order, which differ
    between SQLite builds (Turso's server checks each row), so no statement can see a dangling reference.
    """
    await session.execute(delete(RevisionEntry).where(RevisionEntry.plan_id == plan_id))
    deepest = (await session.execute(select(func.max(Item.depth)).where(Item.plan_id == plan_id))).scalar()
    for depth in range(deepest or 0, -1, -1):
        await session.execute(delete(Item).where(Item.plan_id == plan_id, Item.depth == depth))
    await session.execute(delete(Group).where(Group.plan_id == plan_id))


async def delete_plan_rows(session: AsyncSession, plan_id: uuid.UUID) -> None:
    """Remove a plan and everything under it, children first."""
    await _delete_board(session, plan_id)
    for model in (DayLog, CustomDay, Track):
        await session.execute(delete(model).where(model.plan_id == plan_id))
    await session.execute(delete(Plan).where(Plan.id == plan_id))


async def save_draft(session: AsyncSession, plan: Plan, draft: PlanDraft) -> None:
    """Replace a plan's settings and board with `draft`. Items keep their ids and done state when the draft carries them.

    Writes go parent before child, in a few multi-row INSERTs: tracks, then groups, then items depth by depth,
    then revision entries.
    """
    plan.name, plan.start, plan.end = draft.name, draft.start, draft.end
    plan.weekday_minutes, plan.weekend_minutes = draft.weekday_minutes, draft.weekend_minutes
    plan.revision_weekdays = draft.revision_weekdays
    await session.flush()

    old_done = {i.id: i.done for i in await load_items(session, plan.id)}
    revised = await _revised(session, plan.id)
    await _delete_board(session, plan.id)
    await session.execute(delete(CustomDay).where(CustomDay.plan_id == plan.id))

    # Tracks: keep the ids the draft carries, delete the rest (groups that used them are already gone).
    kept_ids = {t.id for t in draft.tracks if t.id}
    old_tracks = {t.id: t for t in (await session.scalars(select(Track).where(Track.plan_id == plan.id)))}
    removed = [tid for tid in old_tracks if tid not in kept_ids]
    if removed:
        await session.execute(delete(Track).where(Track.id.in_(removed)))
    track_ids, new_tracks = [], []
    for pos, t in enumerate(draft.tracks):
        tr = old_tracks.get(t.id) if t.id in kept_ids else None
        values = dict(name=t.name, color=t.color, target_hours=t.target_hours, position=pos)
        if tr is None:
            tid = uuid.uuid4()
            new_tracks.append(dict(id=tid, plan_id=plan.id, **values))
        else:
            tid = tr.id
            for k, v in values.items():
                setattr(tr, k, v)
        track_ids.append(tid)
    await session.flush()
    await _insert_rows(session, Track, new_tracks)
    await _insert_rows(session, CustomDay, [
        dict(id=uuid.uuid4(), plan_id=plan.id, label=c.label, start=c.start, end=c.end, minutes=c.minutes)
        for c in draft.custom_days])

    # Groups, then items one depth at a time so every parent row exists before its children.
    level: list[tuple[ItemDraft, uuid.UUID, uuid.UUID | None]] = []
    groups = []
    for pos, g in enumerate(draft.groups):
        gid = uuid.uuid4()
        groups.append(dict(id=gid, plan_id=plan.id, name=g.name, position=pos,
                           track_id=track_ids[g.track_index] if g.track_index is not None else None))
        level += [(d, gid, None) for d in g.items]
    await _insert_rows(session, Group, groups)

    depth, used = 0, set()
    while level:
        nxt, rows = [], []
        positions: dict[tuple, int] = {}
        for d, gid, parent in level:
            iid = d.id if d.id in old_done and d.id not in used else uuid.uuid4()
            used.add(iid)
            pos = positions[(gid, parent)] = positions.get((gid, parent), -1) + 1
            rows.append(dict(id=iid, plan_id=plan.id, group_id=gid, parent_id=parent, depth=depth, title=d.title, src=d.src,
                             due=d.due if depth == 0 else None, done=old_done.get(d.id, False) if not d.subs else False,
                             position=pos, ai=d.ai))
            nxt += [(s, gid, iid) for s in d.subs]
        await _insert_rows(session, Item, rows)
        level, depth = nxt, depth + 1

    for rel in ("tracks", "custom_days", "groups"):
        session.expire(plan, [rel])
    await session.refresh(plan, ["tracks", "custom_days", "groups"])
    await reschedule(session, plan, revised)
    await session.flush()


async def to_draft(session: AsyncSession, plan: Plan) -> PlanDraft:
    forest = build_forest(await load_items(session, plan.id))
    index = {t.id: i for i, t in enumerate(plan.tracks)}

    def conv(n: Node) -> ItemDraft:
        return ItemDraft(id=n.item.id, title=n.item.title, src=n.item.src, due=n.item.due, ai=n.item.ai, subs=[conv(c) for c in n.children])

    return PlanDraft(
        name=plan.name, start=plan.start, end=plan.end, weekday_minutes=plan.weekday_minutes, weekend_minutes=plan.weekend_minutes,
        revision_weekdays=plan.revision_weekdays,
        tracks=[TrackDraft(id=t.id, name=t.name, color=t.color, target_hours=t.target_hours) for t in plan.tracks],
        custom_days=[CustomDayDraft(label=c.label, start=c.start, end=c.end, minutes=c.minutes) for c in plan.custom_days],
        groups=[GroupDraft(id=g.id, name=g.name, track_index=index.get(g.track_id), items=[conv(n) for n in forest.get(g.id, [])])
                for g in plan.groups],
    )


# ---------- read models ----------
async def minutes_by_track(session: AsyncSession, plan_id: uuid.UUID) -> tuple[dict[str, int], dict[date, int]]:
    logs = await session.scalars(select(DayLog).where(DayLog.plan_id == plan_id))
    per_track: dict[str, int] = {}
    per_day: dict[date, int] = {}
    for log in logs:
        per_day[log.day] = sum(log.minutes.values())
        for tid, m in log.minutes.items():
            per_track[tid] = per_track.get(tid, 0) + m
    return per_track, per_day


async def plan_card(session: AsyncSession, plan: Plan, user: User, today: date) -> PlanCard:
    per_track, per_day = await minutes_by_track(session, plan.id)
    forest = build_forest(await load_items(session, plan.id))
    tops = [n for nodes in forest.values() for n in nodes]
    total = (plan.end - plan.start).days + 1
    return PlanCard(
        id=plan.id, name=plan.name, start=plan.start, end=plan.end, active=user.active_plan_id == plan.id,
        plan_day=min(max((today - plan.start).days + 1, 0), total), total_days=total, days_left=max((plan.end - today).days, 0),
        hours_logged=round(sum(per_day.values()) / 60, 1), hours_target=sum(t.target_hours for t in plan.tracks),
        items_done=sum(n.done for n in tops), items_total=len(tops),
        tracks=[TrackProgress(id=t.id, name=t.name, color=t.color, hours=round(per_track.get(str(t.id), 0) / 60, 1),
                              target_hours=t.target_hours) for t in plan.tracks],
    )


async def active_plan(session: AsyncSession, user: User) -> Plan | None:
    """The user's active plan; falls back to the newest plan if the pointer is stale."""
    plan = await session.get(Plan, user.active_plan_id) if user.active_plan_id else None
    if plan is None or plan.user_id != user.id:
        plan = await session.scalar(select(Plan).where(Plan.user_id == user.id).order_by(Plan.created_at.desc()).limit(1))
        user.active_plan_id = plan.id if plan else None
    return plan


async def count_plans(session: AsyncSession, user: User) -> int:
    return await session.scalar(select(func.count()).select_from(Plan).where(Plan.user_id == user.id)) or 0
