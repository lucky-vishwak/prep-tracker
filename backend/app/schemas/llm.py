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
