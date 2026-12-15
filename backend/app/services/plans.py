"""Saving plan drafts, rebuilding the revision schedule, and plan read models."""
from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime
from functools import lru_cache
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import DayLog, Item, Plan, RevisionEntry, Track, User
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


# ---------- writing plans ----------
# Turso rolls back an interactive write transaction that stays open for more than a few seconds. Saving a big
# plan took 8-13 s of round trips, so saves failed with FOREIGN KEY errors or, worse, reported success and lost
# every row. Every plan write is therefore built in memory first and sent as ONE script: BEGIN ... COMMIT in a
# single request, children deleted before parents and parents inserted before children.
_ROWS_PER_INSERT = 200


def _lit(v) -> str:
    """A value as an SQLite literal, stored the way SQLAlchemy stores it (UUIDs as 32 hex characters)."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int | float):
        return repr(v)
    if isinstance(v, uuid.UUID):
        return f"'{v.hex}'"
    if isinstance(v, datetime):
        return f"'{v.replace(tzinfo=None).isoformat(sep=' ')}'"
    if isinstance(v, date):
        return f"'{v.isoformat()}'"
    if isinstance(v, list | dict):
        v = json.dumps(v)
    return "'" + str(v).replace("'", "''") + "'"


class _Script:
    def __init__(self) -> None:
        self.sql: list[str] = []

    def add(self, sql: str) -> None:
        self.sql.append(sql)

    def delete(self, table: str, **where) -> None:
        self.add(f"DELETE FROM {table} WHERE " + " AND ".join(f"{k} = {_lit(v)}" for k, v in where.items()))

    def update(self, table: str, key: uuid.UUID, **values) -> None:
        self.add(f"UPDATE {table} SET " + ", ".join(f'"{k}" = {_lit(v)}' for k, v in values.items()) + f" WHERE id = {_lit(key)}")

    def insert(self, table: str, rows: list[dict]) -> None:
        for i in range(0, len(rows), _ROWS_PER_INSERT):
            chunk = rows[i:i + _ROWS_PER_INSERT]
            cols = list(chunk[0])
            values = ",\n".join("(" + ", ".join(_lit(r[c]) for c in cols) + ")" for r in chunk)
            self.add(f"INSERT INTO {table} (" + ", ".join(f'"{c}"' for c in cols) + f") VALUES\n{values}")

    def delete_board(self, plan_id: uuid.UUID, deepest: int) -> None:
        self.delete("revision_entries", plan_id=plan_id)
        for depth in range(deepest, -1, -1):
            self.delete("items", plan_id=plan_id, depth=depth)
        self.delete("board_groups", plan_id=plan_id)

    async def run(self, session: AsyncSession) -> None:
        """Send everything as one atomic script on the session's connection, then forget cached ORM state."""
        if not self.sql:
            return
        conn = await session.connection()
        driver = (await conn.get_raw_connection()).driver_connection  # aiosqlite.Connection
        await driver.commit()  # close the read transaction, if any, so the script owns BEGIN/COMMIT
        await driver.executescript("BEGIN;\n" + ";\n".join(self.sql) + ";\nCOMMIT;")
        session.expire_all()


async def _deepest(session: AsyncSession, plan_id: uuid.UUID) -> int:
    return (await session.execute(select(func.max(Item.depth)).where(Item.plan_id == plan_id))).scalar() or 0


async def delete_plan_rows(session: AsyncSession, plan_id: uuid.UUID, user: User | None = None) -> None:
    """Remove a plan and everything under it, children first, in one script."""
    script = _Script()
    script.delete_board(plan_id, await _deepest(session, plan_id))
    for table in ("day_logs", "custom_days", "tracks"):
        script.delete(table, plan_id=plan_id)
    script.delete("plans", id=plan_id)
    if user is not None and user.active_plan_id == plan_id:
        script.update("users", user.id, active_plan_id=None)
    await script.run(session)


async def save_draft(session: AsyncSession, user: User, draft: PlanDraft, plan: Plan | None = None, activate: bool = False) -> uuid.UUID:
    """Create a plan from `draft` (plan=None) or replace an existing plan's settings and board with it.

    Items keep their ids and done state when the draft carries them, and revisions already marked done are kept.
    Everything is read first, then written in one atomic script. Returns the plan id.
    """
    script = _Script()
    settings = dict(name=draft.name, start=draft.start, end=draft.end, weekday_minutes=draft.weekday_minutes,
                    weekend_minutes=draft.weekend_minutes, revision_weekdays=draft.revision_weekdays)
    if plan is None:
        pid = uuid.uuid4()
        script.insert("plans", [dict(id=pid, user_id=user.id, created_at=datetime.now(UTC), **settings)])
        old_done, revised, old_tracks = {}, {}, {}
    else:
        pid = plan.id
        old_items = await load_items(session, pid)
        old_done = {i.id: i.done for i in old_items}
        revised = await _revised(session, pid)
        old_tracks = {t.id: t for t in await session.scalars(select(Track).where(Track.plan_id == pid))}
        script.update("plans", pid, **settings)
        script.delete_board(pid, max((i.depth for i in old_items), default=0))
        script.delete("custom_days", plan_id=pid)

    # Tracks: keep the ids the draft carries, delete the rest (groups that used them are already gone).
    kept = {t.id for t in draft.tracks if t.id and t.id in old_tracks}
    for tid in old_tracks:
        if tid not in kept:
            script.delete("tracks", id=tid)
    track_ids, new_tracks = [], []
    for pos, t in enumerate(draft.tracks):
        values = dict(name=t.name, color=t.color, target_hours=t.target_hours, position=pos)
        if t.id in kept:
            script.update("tracks", t.id, **values)
            track_ids.append(t.id)
        else:
            tid = uuid.uuid4()
            new_tracks.append(dict(id=tid, plan_id=pid, **values))
            track_ids.append(tid)
    if new_tracks:
        script.insert("tracks", new_tracks)
    if draft.custom_days:
        script.insert("custom_days", [dict(id=uuid.uuid4(), plan_id=pid, label=c.label, start=c.start, end=c.end, minutes=c.minutes)
                                      for c in draft.custom_days])

    # Groups, then items one depth at a time so every parent row exists before its children.
    level: list[tuple[ItemDraft, uuid.UUID, uuid.UUID | None]] = []
    groups = []
    for pos, g in enumerate(draft.groups):
        gid = uuid.uuid4()
        groups.append(dict(id=gid, plan_id=pid, name=g.name, position=pos,
                           track_id=track_ids[g.track_index] if g.track_index is not None else None))
        level += [(d, gid, None) for d in g.items]
    if groups:
        script.insert("board_groups", groups)

    top_ids: dict[int, uuid.UUID] = {}  # id(ItemDraft) -> item id, for the revision schedule
    depth, used = 0, set()
    while level:
        nxt, rows = [], []
        positions: dict[tuple, int] = {}
        for d, gid, parent in level:
            iid = d.id if d.id in old_done and d.id not in used else uuid.uuid4()
            used.add(iid)
            if depth == 0:
                top_ids[id(d)] = iid
            pos = positions[(gid, parent)] = positions.get((gid, parent), -1) + 1
            rows.append(dict(id=iid, plan_id=pid, group_id=gid, parent_id=parent, depth=depth, title=d.title, src=d.src,
                             due=d.due if depth == 0 else None, done=old_done.get(d.id, False) if not d.subs else False,
                             position=pos, ai=d.ai))
            nxt += [(s, gid, iid) for s in d.subs]
        script.insert("items", rows)
        level, depth = nxt, depth + 1

    # Revision schedule, worked out from the draft itself.
    def subs(i: ItemDraft) -> int:
        return sum(1 + subs(s) for s in i.subs)

    topics = [revision.Topic(top_ids[id(i)], i.title, i.due, revision.topic_minutes(_is_dsa(draft.tracks, g.track_index), subs(i)))
              for g in draft.groups for i in g.items if i.due]
    result = revision.build(draft, draft.revision_weekdays, topics, revision_hours(draft.tracks))
    entries = [dict(id=uuid.uuid4(), plan_id=pid, item_id=p.topic.key, day=day, pass_no=p.pass_no, kind=p.kind,
                    minutes=p.minutes, done_on=revised.get((p.topic.key, p.pass_no)))
               for day, planned in result.by_day.items() for p in planned]
    if entries:
        script.insert("revision_entries", entries)

    if activate:
        script.update("users", user.id, active_plan_id=pid)
    await script.run(session)
    return pid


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
