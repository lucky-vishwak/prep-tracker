import uuid
from datetime import UTC, date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def now() -> datetime:
    return datetime.now(UTC)


def pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = pk()
    google_sub: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(320))
    name: Mapped[str] = mapped_column(String(200), default="")
    picture: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    # profile
    display_name: Mapped[str] = mapped_column(String(200), default="")
    current_role: Mapped[str] = mapped_column(String(200), default="")
    target_role: Mapped[str] = mapped_column(String(200), default="")
    years_experience: Mapped[int | None] = mapped_column(Integer, nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")
    linkedin: Mapped[str] = mapped_column(String(300), default="")
    github: Mapped[str] = mapped_column(String(300), default="")

    # settings
    theme: Mapped[str] = mapped_column(String(10), default="system")
    density: Mapped[str] = mapped_column(String(12), default="comfortable")
    week_start: Mapped[str] = mapped_column(String(8), default="monday")
    revision_reminder: Mapped[str] = mapped_column(String(5), default="07:00")
    log_reminder: Mapped[str] = mapped_column(String(5), default="21:30")
    email_reminders: Mapped[bool] = mapped_column(Boolean, default=False)
    weekly_summary: Mapped[bool] = mapped_column(Boolean, default=False)
    active_plan_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)


class Plan(Base):
    __tablename__ = "plans"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    weekday_minutes: Mapped[int] = mapped_column(Integer, default=120)
    weekend_minutes: Mapped[int] = mapped_column(Integer, default=300)
    # ISO weekdays: 0 = Monday … 6 = Sunday
    revision_weekdays: Mapped[list[int]] = mapped_column(JSON, default=lambda: [2, 6])
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    tracks: Mapped[list["Track"]] = relationship(cascade="all, delete-orphan", order_by="Track.position", lazy="selectin")
    custom_days: Mapped[list["CustomDay"]] = relationship(cascade="all, delete-orphan", order_by="CustomDay.start", lazy="selectin")
    groups: Mapped[list["Group"]] = relationship(cascade="all, delete-orphan", order_by="Group.position", lazy="selectin")


class Track(Base):
    __tablename__ = "tracks"
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    color: Mapped[str] = mapped_column(String(9), default="#2b59ff")
    target_hours: Mapped[int] = mapped_column(Integer, default=0)
    position: Mapped[int] = mapped_column(Integer, default=0)


class CustomDay(Base):
    """A date range with its own daily target: leave, holidays, a busy week."""

    __tablename__ = "custom_days"
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(100), default="")
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    minutes: Mapped[int] = mapped_column(Integer, default=0)


class Group(Base):
    """A heading on the board, e.g. "DSA: Striver A2Z"."""

    __tablename__ = "board_groups"
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    track_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tracks.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    position: Mapped[int] = mapped_column(Integer, default=0)


class Item(Base):
    """A board topic (depth 0) or one of its sub-items (depth 1–3)."""

    __tablename__ = "items"
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("board_groups.id", ondelete="CASCADE"), index=True)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("items.id", ondelete="CASCADE"), nullable=True, index=True)
    depth: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(500))
    src: Mapped[str] = mapped_column(String(1000), default="")
    due: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Stored on leaves; a parent counts as done when every child is done.
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)
    # Made by Create with AI and not edited since; the board shows an AI tag.
    ai: Mapped[bool] = mapped_column(Boolean, default=False)


class DayLog(Base):
    __tablename__ = "day_logs"
    __table_args__ = (UniqueConstraint("plan_id", "day", name="uq_daylog_plan_day"),)
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    minutes: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)  # {"<track id>": minutes}
    note: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class RevisionEntry(Base):
    """One scheduled revision of a topic, produced by services.revision."""

    __tablename__ = "revision_entries"
    id: Mapped[uuid.UUID] = pk()
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("items.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    pass_no: Mapped[int] = mapped_column(Integer)  # 0 = first revision
    kind: Mapped[str] = mapped_column(String(8))  # new | again | sweep
    minutes: Mapped[int] = mapped_column(Integer)
    done_on: Mapped[date | None] = mapped_column(Date, nullable=True)


class LlmConfig(Base):
    __tablename__ = "llm_configs"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    provider: Mapped[str] = mapped_column(String(32))
    model: Mapped[str] = mapped_column(String(100))
    extras: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    key_cipher: Mapped[str] = mapped_column(Text)
    key_last4: Mapped[str] = mapped_column(String(4))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LlmStatus(Base):
    """Last key test and today's usage for one LLM config."""

    __tablename__ = "llm_status"
    config_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("llm_configs.id", ondelete="CASCADE"), primary_key=True)
    test_state: Mapped[str] = mapped_column(String(16), default="untested")  # untested | ok | limit | failed
    test_note: Mapped[str] = mapped_column(String(300), default="")
    tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    usage_period: Mapped[str] = mapped_column(String(10), default="")  # the provider day (or month) `used` counts
    used: Mapped[int] = mapped_column(Integer, default=0)
    limited_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str] = mapped_column(String(300), default="")
    # The API model id found for this config on its last test (provider ids change; labels don't).
    resolved_model: Mapped[str] = mapped_column(String(200), default="")


class LlmRouting(Base):
    """Per-user model routing for each AI job. Missing jobs use the default routing."""

    __tablename__ = "llm_routing"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    flows: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AiRun(Base):
    """One Create with AI run: what was asked, each step it took, what it read and the draft it made."""

    __tablename__ = "ai_runs"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # running | waiting | review | error | scheduled | stopped | done
    status: Mapped[str] = mapped_column(String(12), default="running")
    input: Mapped[dict] = mapped_column(JSON, default=dict)
    trace: Mapped[list] = mapped_column(JSON, default=list)
    sources: Mapped[dict] = mapped_column(JSON, default=dict)  # url -> what was read, reused by refine and resume
    facts: Mapped[dict] = mapped_column(JSON, default=dict)
    result: Mapped[dict] = mapped_column(JSON, default=dict)
    failure: Mapped[dict] = mapped_column(JSON, default=dict)
    requests: Mapped[int] = mapped_column(Integer, default=0)
    resume_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
