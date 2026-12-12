import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class GoogleLogin(BaseModel):
    credential: str


class DevLogin(BaseModel):
    email: str = "dev@example.com"
    name: str = "Dev user"


class Profile(ORM):
    display_name: str = Field(default="", max_length=200)
    current_role: str = Field(default="", max_length=200)
    target_role: str = Field(default="", max_length=200)
    years_experience: int | None = Field(default=None, ge=0, le=60)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    linkedin: str = Field(default="", max_length=300)
    github: str = Field(default="", max_length=300)


class Preferences(ORM):
    theme: Literal["light", "dark", "system"] = "system"
    density: Literal["comfortable", "compact"] = "comfortable"
    week_start: Literal["monday", "sunday"] = "monday"
    revision_reminder: str = Field(default="07:00", pattern=r"^\d{2}:\d{2}$")
    log_reminder: str = Field(default="21:30", pattern=r"^\d{2}:\d{2}$")
    email_reminders: bool = False
    weekly_summary: bool = False


class Account(ORM):
    id: uuid.UUID
    email: str
    name: str
    picture: str
    active_plan_id: uuid.UUID | None
    profile: Profile
    preferences: Preferences


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    account: Account
