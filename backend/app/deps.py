import uuid

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Card, Item, Plan, User


async def owned_plan(session: AsyncSession, plan_id: uuid.UUID, user: User) -> Plan:
    plan = await session.get(Plan, plan_id)
    if plan is None or plan.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plan not found")
    return plan


async def owned_item(session: AsyncSession, item_id: uuid.UUID, user: User) -> Item:
    item = await session.get(Item, item_id)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    await owned_plan(session, item.plan_id, user)
    return item


async def owned_card(session: AsyncSession, card_id: uuid.UUID, user: User) -> Card:
    card = await session.get(Card, card_id)
    if card is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Card not found")
    await owned_plan(session, card.plan_id, user)
    return card


def check_track(plan: Plan, track_id: uuid.UUID | None) -> None:
    if track_id is not None and track_id not in {t.id for t in plan.tracks}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "track_id does not belong to this plan")
