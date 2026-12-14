import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class LlmIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    provider: str
    model: str = Field(min_length=1, max_length=100)
    extras: dict[str, str] = Field(default_factory=dict)
    # Required on create; empty on update keeps the stored key.
    api_key: str = Field(default="", max_length=500)


class LlmOut(BaseModel):
    id: uuid.UUID
    name: str
    provider: str
    model: str
    extras: dict[str, str]
    key_last4: str
    limit: str
    created_at: datetime


class LlmState(BaseModel):
    state: str  # untested | testing | ok | limit | failed
    note: str
    tested_at: datetime | None


class LlmUsage(BaseModel):
    used: int
    limit: int
    per: str  # "today" | "this month"
    rpm: int
    reset: datetime
    out_until: datetime | None


class LlmOutFull(LlmOut):
    display: str
    color: str
    kind: str  # chat | rerank
    ctx: int
    speed: str
    status: LlmState
    usage: LlmUsage


class FlowNode(BaseModel):
    config_id: str
    conds: dict[str, bool] = Field(default_factory=dict)
    share: int = 50


class Flow(BaseModel):
    strategy: str = "order"
    final: str = "pause"
    threshold: str = "32"
    lanes: list[list[FlowNode]] = Field(default_factory=lambda: [[]])


class RoutingIn(BaseModel):
    flows: dict[str, Flow]
