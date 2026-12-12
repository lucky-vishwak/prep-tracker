import uuid
from datetime import date

from pydantic import BaseModel


class ScheduleEntry(BaseModel):
    topic: str
    kind: str  # new | again | sweep
    pass_no: int
    minutes: int


class ScheduleDay(BaseModel):
    day: date
    budget: int
    minutes: int
    final: bool
    entries: list[ScheduleEntry]


class Schedule(BaseModel):
    days: list[ScheduleDay]
    revision_days: int
    total_minutes: int
    topics: int
    per_topic: float
    budget_note: str
    warning: str


class Task(BaseModel):
    title: str
    src: str


class SessionTopic(BaseModel):
    entry_id: uuid.UUID
    item_id: uuid.UUID
    title: str
    src: str
    track: str
    color: str
    kind: str
    pass_no: int
    minutes: int
    done: bool
    tasks: list[Task]
    next_day: date | None


class UpcomingDay(BaseModel):
    day: date
    budget: int
    minutes: int
    entries: list[ScheduleEntry]


class RevisionView(BaseModel):
    today: date
    session_day: date | None
    is_today: bool
    topics: list[SessionTopic]
    upcoming: list[UpcomingDay]
    revision_days: int
    weekdays: list[int]
