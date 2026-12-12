"""Board items, daily logs and revision cards."""
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Query, status
from sqlalchemy import func, select

from ..auth import CurrentUser, Session
from ..deps import check_track, owned_card, owned_item, owned_plan
from ..models import Card, DayLog, Item
from ..schemas import CardIn, CardOut, CardReview, ItemIn, ItemOut, ItemPatch, LogIn, LogOut

router = APIRouter(prefix="/api", tags=["work"])


# ---------- items ----------
@router.get("/plans/{plan_id}/items", response_model=list[ItemOut])
async def list_items(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    await owned_plan(session, plan_id, user)
    rows = await session.scalars(select(Item).where(Item.plan_id == plan_id).order_by(Item.due, Item.position))
    return rows.all()


@router.post("/plans/{plan_id}/items", response_model=ItemOut, status_code=status.HTTP_201_CREATED)
async def create_item(plan_id: uuid.UUID, body: ItemIn, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    check_track(plan, body.track_id)
    pos = await session.scalar(select(func.coalesce(func.max(Item.position), 0)).where(Item.plan_id == plan_id))
    item = Item(plan_id=plan_id, position=(pos or 0) + 1, **body.model_dump())
    session.add(item)
    await session.commit()
    await session.refresh(item)
    return item


@router.patch("/items/{item_id}", response_model=ItemOut)
async def update_item(item_id: uuid.UUID, body: ItemPatch, user: CurrentUser, session: Session,
                      today: date | None = Query(default=None)):
    item = await owned_item(session, item_id, user)
    changes = body.model_dump(exclude_unset=True)
    if "track_id" in changes:
        check_track(await owned_plan(session, item.plan_id, user), changes["track_id"])
    for k, v in changes.items():
        setattr(item, k, v)
    if "done" in changes:
        item.done_at = (today or date.today()) if item.done else None
    await session.commit()
    await session.refresh(item)
    return item


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(item_id: uuid.UUID, user: CurrentUser, session: Session):
    await session.delete(await owned_item(session, item_id, user))
    await session.commit()


# ---------- day logs ----------
@router.get("/plans/{plan_id}/logs", response_model=list[LogOut])
async def list_logs(plan_id: uuid.UUID, user: CurrentUser, session: Session,
                    start: date | None = None, end: date | None = None):
    await owned_plan(session, plan_id, user)
    q = select(DayLog).where(DayLog.plan_id == plan_id)
    if start:
        q = q.where(DayLog.day >= start)
    if end:
        q = q.where(DayLog.day <= end)
    return (await session.scalars(q.order_by(DayLog.day))).all()


@router.get("/plans/{plan_id}/logs/{day}", response_model=LogOut)
async def get_log(plan_id: uuid.UUID, day: date, user: CurrentUser, session: Session):
    await owned_plan(session, plan_id, user)
    log = await session.scalar(select(DayLog).where(DayLog.plan_id == plan_id, DayLog.day == day))
    return log or LogOut(day=day, minutes={}, note="")


@router.put("/plans/{plan_id}/logs/{day}", response_model=LogOut)
async def save_log(plan_id: uuid.UUID, day: date, body: LogIn, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    valid = {str(t.id) for t in plan.tracks}
    minutes = {k: v for k, v in body.minutes.items() if k in valid and v > 0}
    log = await session.scalar(select(DayLog).where(DayLog.plan_id == plan_id, DayLog.day == day))
    if log is None:
        log = DayLog(plan_id=plan_id, day=day)
        session.add(log)
    log.minutes, log.note = minutes, body.note.strip()
    await session.commit()
    await session.refresh(log)
    return log


# ---------- revision cards ----------
@router.get("/plans/{plan_id}/cards", response_model=list[CardOut])
async def list_cards(plan_id: uuid.UUID, user: CurrentUser, session: Session,
                     due: bool = False, today: date | None = None):
    await owned_plan(session, plan_id, user)
    q = select(Card).where(Card.plan_id == plan_id)
    if due:
        q = q.where(Card.next_review <= (today or date.today()))
    return (await session.scalars(q.order_by(Card.next_review, Card.created_at))).all()


@router.post("/plans/{plan_id}/cards", response_model=CardOut, status_code=status.HTTP_201_CREATED)
async def create_card(plan_id: uuid.UUID, body: CardIn, user: CurrentUser, session: Session,
                      today: date | None = None):
    plan = await owned_plan(session, plan_id, user)
    check_track(plan, body.track_id)
    card = Card(plan_id=plan_id, step=0, next_review=(today or date.today()) + timedelta(days=plan.gaps[0]),
                **body.model_dump())
    session.add(card)
    await session.commit()
    await session.refresh(card)
    return card


@router.post("/cards/{card_id}/review", response_model=CardOut)
async def review_card(card_id: uuid.UUID, body: CardReview, user: CurrentUser, session: Session):
    """'got' moves the card to the next gap (and retires it after the last);
    'forgot' sends it back to tomorrow."""
    card = await owned_card(session, card_id, user)
    plan = await owned_plan(session, card.plan_id, user)
    today = body.today or date.today()
    if body.result == "got":
        card.step += 1
        card.next_review = today + timedelta(days=plan.gaps[card.step]) if card.step < len(plan.gaps) else None
    else:
        card.step, card.next_review = 0, today + timedelta(days=1)
    card.last_reviewed = today
    await session.commit()
    await session.refresh(card)
    return card


@router.delete("/cards/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_card(card_id: uuid.UUID, user: CurrentUser, session: Session):
    await session.delete(await owned_card(session, card_id, user))
    await session.commit()
