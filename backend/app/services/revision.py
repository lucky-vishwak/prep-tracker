"""Revision scheduler.

Given a plan's topics (board items with due dates), its daily targets and the
weekdays chosen for revision, decide which topics are revised on which day and
for how long. Rules (also shown to the user in the plan wizard):

1. A topic joins revision once its due date has passed.
2. It comes back on the next revision day, then about 2, 4, 7 and 16 days
   after each revision (five passes in all).
3. Each pass gets less time than the last: 100%, 60%, 40%, 25%, 15%.
4. A topic's full time depends on its size (see `topic_minutes`).
5. A revision day's time comes from the Revision track's hours spread over all
   revision days, but never more than half of that day's study time.
6. If a day overflows, older topics shrink first (to 5 min each). New topics
   keep their full time; if they don't fit, they move to the next revision day.
   If even 5 min each won't fit, the most-revised topics wait a day.
7. The last revision day uses the whole day to sweep every topic.
"""
from __future__ import annotations

import math
from collections.abc import Hashable, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..schemas.revision import Schedule, ScheduleDay, ScheduleEntry
from .calendar import Schedulable, days, target_for

GAPS = [1, 2, 4, 7, 16]  # days to the next pass, counted from the pass before
FACTORS = [1.0, 0.6, 0.4, 0.25, 0.15]
MIN_MINUTES = 5
NEW_SHARE = 0.75  # new topics may fill at most this share of a day


def _round(x: float) -> int:
    return math.floor(x + 0.5)


def topic_minutes(is_dsa: bool, sub_items: int) -> int:
    """Full revision time: DSA re-solves problems, other tracks recall concepts."""
    return min(90, 20 + (8 if is_dsa else 5) * sub_items)


@dataclass
class Topic:
    key: Hashable
    title: str
    due: date
    full: int


@dataclass
class _Pending:
    topic: Topic
    pass_no: int = 0
    ready: date = field(default=date.min)


@dataclass
class Planned:
    topic: Topic
    kind: str
    pass_no: int
    minutes: int


@dataclass
class Result:
    by_day: dict[date, list[Planned]]
    schedule: Schedule


def day_budgets(plan: Schedulable, weekdays: Sequence[int], revision_hours: int | None) -> tuple[dict[date, int], int]:
    """Minutes available on each revision day (rule 5 and 7), and the per-day share of the Revision track."""
    dates = [d for d in days(plan.start, plan.end) if d.weekday() in set(weekdays)]
    if not dates:
        return {}, 0
    share = _round(revision_hours * 60 / len(dates)) if revision_hours is not None else 60
    budgets = {d: min(share, _round(target_for(plan, d)[0] * 0.5)) for d in dates}
    budgets[dates[-1]] = target_for(plan, dates[-1])[0]
    return budgets, share


def build(plan: Schedulable, weekdays: Sequence[int], topics: Sequence[Topic], revision_hours: int | None) -> Result:
    budgets, track_budget = day_budgets(plan, weekdays, revision_hours)
    dates = list(budgets)
    last = dates[-1] if dates else None
    pending = [_Pending(t, 0, t.due + timedelta(days=1)) for t in topics]
    by_day: dict[date, list[Planned]] = {}
    out_days: list[ScheduleDay] = []
    over_names: list[str] = []
    over = total = passes = 0

    for day in dates:
        budget = budgets[day]
        ready = [p for p in pending if p.ready <= day]
        if not ready and day != last:
            continue
        news = sorted((p for p in ready if p.pass_no == 0), key=lambda p: p.topic.due)
        olds = sorted((p for p in ready if p.pass_no > 0), key=lambda p: p.pass_no)
        planned: list[tuple[_Pending | None, Planned]] = []
        used = 0

        for p in news:  # new topics keep full time; the rest wait for the next revision day
            if not planned or used + p.topic.full <= budget * NEW_SHARE:
                planned.append((p, Planned(p.topic, "new", 0, p.topic.full)))
                used += p.topic.full

        max_old = max(0, (budget - used) // MIN_MINUTES)
        if day != last and len(olds) > max_old:  # most-revised topics wait a day
            olds = olds[:max_old]
        want = [max(MIN_MINUTES, _round(p.topic.full * FACTORS[p.pass_no])) for p in olds]
        want_sum, room = sum(want), max(budget - used, len(olds) * MIN_MINUTES)
        extra, spare = want_sum - MIN_MINUTES * len(olds), room - MIN_MINUTES * len(olds)
        for p, w in zip(olds, want, strict=True):
            if want_sum > room:  # shrink older topics proportionally, never below 5 min
                w = MIN_MINUTES + (math.floor((w - MIN_MINUTES) * max(0, spare) / extra) if extra > 0 else 0)
            planned.append((p, Planned(p.topic, "again", p.pass_no, w)))
            used += w

        for p, _ in planned:  # schedule each topic's next pass from the day it actually happened
            p.pass_no += 1
            if p.pass_no < len(GAPS):
                p.ready = day + timedelta(days=GAPS[p.pass_no])
            else:
                pending.remove(p)

        if day == last:
            seen = {pl.topic.key for _, pl in planned}
            for t in topics:
                if t.due <= day and t.key not in seen:
                    m = max(MIN_MINUTES, _round(t.full * FACTORS[-1]))
                    planned.append((None, Planned(t, "sweep", len(GAPS), m)))
                    used += m

        if not planned:
            continue
        if used > budget + MIN_MINUTES:
            over += 1
            big = [pl.topic.title for _, pl in planned if pl.kind == "new" and pl.minutes > budget]
            over_names += [t for t in big if t not in over_names]
        total += used
        passes += len(planned)
        by_day[day] = [pl for _, pl in planned]
        out_days.append(ScheduleDay(
            day=day, budget=budget, minutes=used, final=day == last,
            entries=[ScheduleEntry(topic=pl.topic.title, kind=pl.kind, pass_no=pl.pass_no, minutes=pl.minutes) for _, pl in planned],
        ))

    warning = ""
    if over:
        warning = f"{over} revision day{' runs' if over == 1 else 's run'} over its time"
        if over_names:
            warning += f" because {', '.join(over_names)} {'is' if len(over_names) == 1 else 'are'} bigger than one session"
        warning += ". Pick fewer, longer revision days (weekends), or give the Revision track more hours."
    budget_note = (
        f"{revision_hours} h over {len(dates)} revision days, about {track_budget} min each"
        if revision_hours is not None else "no Revision track, so 60 min each"
    ) + ", but never more than half of that day's study time"

    return Result(by_day, Schedule(
        days=out_days, revision_days=len(out_days), total_minutes=total, topics=len(topics),
        per_topic=round(passes / len(topics), 1) if topics else 0.0, budget_note=budget_note, warning=warning,
    ))
