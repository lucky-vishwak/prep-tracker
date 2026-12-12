import uuid
from datetime import date

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import delete, select

from ..deps import CurrentUser, Session, owned_plan
from ..models import DayLog, Item, Plan, RevisionEntry
from ..schemas.plans import PlanCard, PlanDraft, TemplateCard
from ..schemas.revision import Schedule
from ..services import plans as svc

router = APIRouter(prefix="/api", tags=["plans"])
Today = Query(default=None, description="The client's local date")


@router.get("/templates", response_model=list[TemplateCard])
async def list_templates():
    return svc.template_cards()


@router.get("/templates/{key}", response_model=PlanDraft)
async def get_template(key: str, start: date | None = None):
    draft = svc.template_draft(key, start)
    if draft is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Template not found")
    return draft


@router.post("/revision/preview", response_model=Schedule)
async def preview_revision(draft: PlanDraft):
    return svc.preview(draft).schedule


@router.get("/plans", response_model=list[PlanCard])
async def list_plans(user: CurrentUser, session: Session, today: date | None = Today):
    today = today or date.today()
    await svc.active_plan(session, user)
    plans = await session.scalars(select(Plan).where(Plan.user_id == user.id).order_by(Plan.created_at))
    cards = [await svc.plan_card(session, p, user, today) for p in plans]
    await session.commit()
    return sorted(cards, key=lambda c: not c.active)


@router.post("/plans", response_model=PlanCard, status_code=status.HTTP_201_CREATED)
async def create_plan(draft: PlanDraft, user: CurrentUser, session: Session, today: date | None = Today):
    plan = Plan(user_id=user.id, name=draft.name, start=draft.start, end=draft.end, tracks=[], custom_days=[], groups=[])
    session.add(plan)
    await session.flush()
    await svc.save_draft(session, plan, draft)
    user.active_plan_id = plan.id  # a new plan becomes the active one
    await session.commit()
    return await svc.plan_card(session, plan, user, today or date.today())


@router.get("/plans/{plan_id}/draft", response_model=PlanDraft)
async def get_draft(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    return await svc.to_draft(session, await owned_plan(session, plan_id, user))


@router.put("/plans/{plan_id}", response_model=PlanCard)
async def update_plan(plan_id: uuid.UUID, draft: PlanDraft, user: CurrentUser, session: Session, today: date | None = Today):
    plan = await owned_plan(session, plan_id, user)
    await svc.save_draft(session, plan, draft)
    await session.commit()
    return await svc.plan_card(session, plan, user, today or date.today())


@router.post("/plans/{plan_id}/activate", response_model=PlanCard)
async def activate_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session, today: date | None = Today):
    plan = await owned_plan(session, plan_id, user)
    user.active_plan_id = plan.id
    await session.commit()
    return await svc.plan_card(session, plan, user, today or date.today())


@router.post("/plans/{plan_id}/duplicate", response_model=PlanCard, status_code=status.HTTP_201_CREATED)
async def duplicate_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session, today: date | None = Today):
    draft = await svc.to_draft(session, await owned_plan(session, plan_id, user))
    draft = _without_ids(draft)
    draft.name = f"{draft.name} (copy)"[:200]
    copy = Plan(user_id=user.id, name=draft.name, start=draft.start, end=draft.end, tracks=[], custom_days=[], groups=[])
    session.add(copy)
    await session.flush()
    await svc.save_draft(session, copy, draft)
    await session.commit()
    return await svc.plan_card(session, copy, user, today or date.today())


def _without_ids(draft: PlanDraft) -> PlanDraft:
    """A copy of `draft` whose tracks, groups and items will be created fresh."""
    def strip(items):
        for i in items:
            i.id = None
            strip(i.subs)

    draft = draft.model_copy(deep=True)
    for t in draft.tracks:
        t.id = None
    for g in draft.groups:
        g.id = None
        strip(g.items)
    return draft


@router.delete("/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_plan(plan_id: uuid.UUID, user: CurrentUser, session: Session):
    plan = await owned_plan(session, plan_id, user)
    # Child rows are removed explicitly so this works even where SQLite foreign keys are off.
    for model in (RevisionEntry, Item, DayLog):
        await session.execute(delete(model).where(model.plan_id == plan.id))
    await session.delete(plan)
    if user.active_plan_id == plan.id:
        user.active_plan_id = None
    await session.flush()
    await svc.active_plan(session, user)
    await session.commit()
