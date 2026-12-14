"""Plan drafts (what the wizard sends) and the read models built from plans."""
from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel, Field, field_validator, model_validator

MAX_SUB_DEPTH = 3


class TrackDraft(BaseModel):
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=100)
    color: str = Field(default="#2b59ff", pattern=r"^#[0-9a-fA-F]{6}$")
    target_hours: int = Field(default=0, ge=0, le=10000)


class CustomDayDraft(BaseModel):
    label: str = Field(default="", max_length=100)
    start: date
    end: date
    minutes: int = Field(ge=0, le=1440)

    @model_validator(mode="after")
    def ordered(self):
        if self.end < self.start:
            raise ValueError("a custom day range must end on or after its start")
        return self


class ItemDraft(BaseModel):
    id: uuid.UUID | None = None
    title: str = Field(min_length=1, max_length=500)
    src: str = Field(default="", max_length=1000)
    due: date | None = None
    ai: bool = False
    subs: list[ItemDraft] = Field(default_factory=list)

    @field_validator("src")
    @classmethod
    def web_link(cls, v: str) -> str:
        v = v.strip()
        if v and not v.startswith(("https://", "http://")):
            raise ValueError("source links must start with https://")
        return v


class GroupDraft(BaseModel):
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=200)
    track_index: int | None = Field(default=None, ge=0)
    items: list[ItemDraft] = Field(default_factory=list)


class PlanDraft(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    start: date
    end: date
    weekday_minutes: int = Field(default=120, ge=0, le=1440)
    weekend_minutes: int = Field(default=300, ge=0, le=1440)
    revision_weekdays: list[int] = Field(default_factory=lambda: [2, 6])
    tracks: list[TrackDraft] = Field(default_factory=list)
    custom_days: list[CustomDayDraft] = Field(default_factory=list)
    groups: list[GroupDraft] = Field(default_factory=list)

    @field_validator("revision_weekdays")
    @classmethod
    def weekdays(cls, v: list[int]) -> list[int]:
        return sorted({d for d in v if 0 <= d <= 6})

    @model_validator(mode="after")
    def check(self):
        if self.end < self.start:
            raise ValueError("the plan must end on or after its start")
        if (self.end - self.start).days > 730:
            raise ValueError("plans can be at most two years long")

        def depth(items: list[ItemDraft], level: int) -> None:
            for it in items:
                if it.subs and level >= MAX_SUB_DEPTH:
                    raise ValueError(f"sub-items can go at most {MAX_SUB_DEPTH} levels deep")
                depth(it.subs, level + 1)

        for g in self.groups:
            if g.track_index is not None and g.track_index >= len(self.tracks):
                raise ValueError(f'group "{g.name}" points at a track that does not exist')
            for it in g.items:
                depth(it.subs, 0)
        return self


# ---------- read models ----------
class TrackOut(BaseModel):
    id: uuid.UUID
    name: str
    color: str
    target_hours: int


class TrackProgress(BaseModel):
    id: uuid.UUID
    name: str
    color: str
    hours: float
    target_hours: int


class PlanCard(BaseModel):
    id: uuid.UUID
    name: str
    start: date
    end: date
    active: bool
    plan_day: int
    total_days: int
    days_left: int
    hours_logged: float
    hours_target: int
    items_done: int
    items_total: int
    tracks: list[TrackProgress]


class TemplateCard(BaseModel):
    key: str
    name: str
    description: str
    days: int
    tracks: int
    items: int
    sub_items: int


class HeatDay(BaseModel):
    day: date
    minutes: int
    target: int
    special: bool


class TrackStat(TrackProgress):
    items_done: int
    items_total: int
    subs_done: int
    subs_total: int
    overdue: int


class DueItem(BaseModel):
    id: uuid.UUID
    title: str
    due: date
    track: str
    color: str
    subs_done: int
    subs_total: int
    next_sub: str


class CustomDayOut(BaseModel):
    label: str
    start: date
    end: date
    minutes: int


class Dashboard(BaseModel):
    plan: PlanCard
    today: date
    target_today: int
    logged_today: int
    streak: int
    heat: list[HeatDay]
    tracks: list[TrackStat]
    due_soon: list[DueItem]
    next_custom: CustomDayOut | None
    revision_topics: int
    revision_minutes: int


class BoardNode(BaseModel):
    id: uuid.UUID
    title: str
    src: str
    due: date | None
    done: bool
    ai: bool = False
    subs_done: int
    subs_total: int
    children: list[BoardNode]


class BoardGroup(BaseModel):
    id: uuid.UUID
    name: str
    track_id: uuid.UUID | None
    track: str
    color: str
    items: list[BoardNode]


class Board(BaseModel):
    tracks: list[TrackOut]
    groups: list[BoardGroup]


class DoneIn(BaseModel):
    done: bool


class LogIn(BaseModel):
    minutes: dict[str, int] = Field(default_factory=dict)
    note: str = Field(default="", max_length=5000)


class LogOut(BaseModel):
    day: date
    minutes: dict[str, int]
    note: str
    target: int
