"""Daily study targets for a plan or a plan draft (both expose the same fields)."""
from collections.abc import Iterator, Sequence
from datetime import date, timedelta
from typing import Protocol


class _Range(Protocol):
    start: date
    end: date
    minutes: int


class Schedulable(Protocol):
    start: date
    end: date
    weekday_minutes: int
    weekend_minutes: int
    custom_days: Sequence[_Range]


def days(start: date, end: date) -> Iterator[date]:
    d = start
    while d <= end:
        yield d
        d += timedelta(days=1)


def target_for(plan: Schedulable, day: date) -> tuple[int, bool]:
    """Minutes planned for `day`, and whether a custom day set it."""
    for c in plan.custom_days:
        if c.start <= day <= c.end:
            return c.minutes, True
    return (plan.weekend_minutes if day.weekday() >= 5 else plan.weekday_minutes), False


def available_minutes(plan: Schedulable) -> int:
    return sum(target_for(plan, d)[0] for d in days(plan.start, plan.end))
