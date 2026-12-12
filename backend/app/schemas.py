import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth ----------
class GoogleLogin(BaseModel):
    credential: str


class DevLogin(BaseModel):
    email: str = "dev@example.com"
    name: str = "Dev user"


class UserOut(ORM):
    id: uuid.UUID
    email: str
    name: str
    picture: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# ---------- plans ----------
class TrackIn(BaseModel):
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=100)
    color: str = Field(default="#2b59ff", pattern=r"^#[0-9a-fA-F]{6}$")
    target_hours: int = Field(default=0, ge=0)


class TrackOut(ORM):
    id: uuid.UUID
    name: str
    color: str
    target_hours: int


class PeriodIn(BaseModel):
    label: str = ""
    start: date
    end: date
    minutes: int = Field(ge=0)

    @model_validator(mode="after")
    def ordered(self):
        if self.end < self.start:
            raise ValueError("end must be on or after start")
        return self


class PeriodOut(ORM):
    id: uuid.UUID
    label: str
    start: date
    end: date
    minutes: int


class PlanIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    start: date
    target: date
    weekday_minutes: int = Field(default=120, ge=0)
    weekend_minutes: int = Field(default=300, ge=0)
    gaps: list[int] = Field(default_factory=lambda: [1, 3, 7, 14, 30])
    tracks: list[TrackIn] = Field(default_factory=list)
    periods: list[PeriodIn] = Field(default_factory=list)

    @field_validator("gaps")
    @classmethod
    def positive_gaps(cls, v: list[int]) -> list[int]:
        v = [g for g in v if g > 0]
        return v or [1, 3, 7, 14, 30]

    @model_validator(mode="after")
    def ordered(self):
        if self.target < self.start:
            raise ValueError("target must be on or after start")
        return self


class PlanOut(ORM):
    id: uuid.UUID
    name: str
    start: date
    target: date
    weekday_minutes: int
    weekend_minutes: int
    gaps: list[int]
    tracks: list[TrackOut]
    periods: list[PeriodOut]


# ---------- items ----------
class ItemIn(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    track_id: uuid.UUID | None = None
    group: str = ""
    due: date | None = None


class ItemPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    track_id: uuid.UUID | None = None
    group: str | None = None
    due: date | None = None
    done: bool | None = None


class ItemOut(ORM):
    id: uuid.UUID
    track_id: uuid.UUID | None
    group: str
    title: str
    due: date | None
    done: bool
    done_at: date | None
    position: int


# ---------- logs ----------
class LogIn(BaseModel):
    minutes: dict[str, int] = Field(default_factory=dict)
    note: str = ""

    @field_validator("minutes")
    @classmethod
    def non_negative(cls, v: dict[str, int]) -> dict[str, int]:
        return {k: max(0, int(m)) for k, m in v.items()}


class LogOut(ORM):
    day: date
    minutes: dict[str, int]
    note: str


# ---------- cards ----------
class CardIn(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    track_id: uuid.UUID | None = None
    note: str = ""


class CardReview(BaseModel):
    result: Literal["got", "forgot"]
    today: date | None = None  # client's local date; defaults to server date


class CardOut(ORM):
    id: uuid.UUID
    track_id: uuid.UUID | None
    title: str
    note: str
    step: int
    next_review: date | None
    last_reviewed: date | None


# ---------- summary ----------
class HeatDay(BaseModel):
    day: date
    minutes: int
    target: int
    special: bool


class TrackStat(BaseModel):
    track_id: uuid.UUID
    name: str
    color: str
    hours: float
    target_hours: int
    items_done: int
    items_total: int
    overdue: int


class Summary(BaseModel):
    today: date
    plan_day: int
    total_days: int
    days_left: int
    hours_logged: float
    hours_target: int
    items_done: int
    items_total: int
    streak: int
    cards_due: int
    heat: list[HeatDay]
    tracks: list[TrackStat]


# ---------- import / export ----------
class ExportItem(BaseModel):
    title: str
    track: str = ""  # track name
    group: str = ""
    due: date | None = None
    done: bool = False


class PlanExport(BaseModel):
    plan: PlanIn
    items: list[ExportItem] = Field(default_factory=list)
