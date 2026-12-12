"""Saving plan drafts, rebuilding the revision schedule, and plan read models."""
from __future__ import annotations

import json
import uuid
from datetime import date
from functools import lru_cache
from pathlib import Path

from sqlalchemy import delete, func, select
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
    session.add_all(
        RevisionEntry(plan_id=plan.id, item_id=p.topic.key, day=day, pass_no=p.pass_no, kind=p.kind, minutes=p.minutes,
                      done_on=done.get((p.topic.key, p.pass_no)))
        for day, planned in result.by_day.items() for p in planned
    )


# ---------- drafts <-> database ----------
async def save_draft(session: AsyncSession, plan: Plan, draft: PlanDraft) -> None:
    """Replace a plan's settings and board with `draft`. Items keep their ids and done state when the draft carries them."""
    plan.name, plan.start, plan.end = draft.name, draft.start, draft.end
    plan.weekday_minutes, plan.weekend_minutes = draft.weekday_minutes, draft.weekend_minutes
    plan.revision_weekdays = draft.revision_weekdays

    old_tracks = {t.id: t for t in plan.tracks}
    tracks = []
    for pos, t in enumerate(draft.tracks):
        tr = old_tracks.get(t.id) if t.id else None
        tr = tr or Track(id=uuid.uuid4(), plan_id=plan.id)
        tr.name, tr.color, tr.target_hours, tr.position = t.name, t.color, t.target_hours, pos
        tracks.append(tr)
    plan.tracks = tracks
    plan.custom_days = [CustomDay(label=c.label, start=c.start, end=c.end, minutes=c.minutes) for c in draft.custom_days]

    old_items = {i.id: i.done for i in await load_items(session, plan.id)}
    revised = await _revised(session, plan.id)
    await session.execute(delete(RevisionEntry).where(RevisionEntry.plan_id == plan.id))
    await session.execute(delete(Item).where(Item.plan_id == plan.id))
    plan.groups = []
    await session.flush()

    def add(items: list[ItemDraft], group_id: uuid.UUID, parent: uuid.UUID | None, depth: int) -> None:
        for pos, d in enumerate(items):
            iid = d.id if d.id in old_items else uuid.uuid4()
            leaf_done = old_items.get(d.id, False) if not d.subs else False
            session.add(Item(id=iid, plan_id=plan.id, group_id=group_id, parent_id=parent, depth=depth, title=d.title,
                             src=d.src, due=d.due if depth == 0 else None, done=leaf_done, position=pos))
            add(d.subs, group_id, iid, depth + 1)

    for pos, g in enumerate(draft.groups):
        group = Group(id=uuid.uuid4(), plan_id=plan.id, name=g.name, position=pos,
                      track_id=tracks[g.track_index].id if g.track_index is not None else None)
        plan.groups.append(group)
        await session.flush()
        add(g.items, group.id, None, 0)
    await session.flush()
    await reschedule(session, plan, revised)


async def to_draft(session: AsyncSession, plan: Plan) -> PlanDraft:
    forest = build_forest(await load_items(session, plan.id))
    index = {t.id: i for i, t in enumerate(plan.tracks)}

    def conv(n: Node) -> ItemDraft:
        return ItemDraft(id=n.item.id, title=n.item.title, src=n.item.src, due=n.item.due, subs=[conv(c) for c in n.children])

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
