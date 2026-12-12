import uuid
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from .db import get_session
from .models import Item, LlmConfig, Plan, RevisionEntry, User
from .security import read_token

bearer = HTTPBearer(auto_error=False)
Session = Annotated[AsyncSession, Depends(get_session)]


async def current_user(creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)], session: Session) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    try:
        user_id = read_token(creds.credentials)
    except (jwt.PyJWTError, KeyError, ValueError) as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired, sign in again") from exc
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User not found")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


async def owned_plan(session: AsyncSession, plan_id: uuid.UUID, user: User) -> Plan:
    plan = await session.get(Plan, plan_id)
    if plan is None or plan.user_id != user.id:
        raise _not_found("Plan")
    return plan


async def owned_item(session: AsyncSession, item_id: uuid.UUID, user: User) -> Item:
    item = await session.get(Item, item_id)
    if item is None:
        raise _not_found("Item")
    await owned_plan(session, item.plan_id, user)
    return item


async def owned_entry(session: AsyncSession, entry_id: uuid.UUID, user: User) -> RevisionEntry:
    entry = await session.get(RevisionEntry, entry_id)
    if entry is None:
        raise _not_found("Revision entry")
    await owned_plan(session, entry.plan_id, user)
    return entry


async def owned_llm(session: AsyncSession, config_id: uuid.UUID, user: User) -> LlmConfig:
    cfg = await session.get(LlmConfig, config_id)
    if cfg is None or cfg.user_id != user.id:
        raise _not_found("LLM config")
    return cfg
