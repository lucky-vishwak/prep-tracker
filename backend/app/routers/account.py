from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select

from ..config import get_settings
from ..deps import CurrentUser, Session
from ..models import LlmConfig, Plan, User
from ..schemas.account import Account, DevLogin, GoogleLogin, Preferences, Profile, TokenOut
from ..security import create_token, verify_google_credential
from ..services import plans as plans_svc
from ..services.plans import active_plan

router = APIRouter(prefix="/api", tags=["account"])


def account_of(user: User) -> Account:
    return Account(
        id=user.id, email=user.email, name=user.name, picture=user.picture, active_plan_id=user.active_plan_id,
        profile=Profile.model_validate(user), preferences=Preferences.model_validate(user),
    )


async def _sign_in(session, sub: str, email: str, name: str, picture: str) -> TokenOut:
    user = await session.scalar(select(User).where(User.google_sub == sub))
    if user is None:
        user = User(google_sub=sub, email=email, name=name, picture=picture, display_name=name)
        session.add(user)
    else:
        user.email, user.name, user.picture = email, name, picture
    await session.commit()
    await session.refresh(user)
    return TokenOut(access_token=create_token(user.id), account=account_of(user))


@router.post("/auth/google", response_model=TokenOut)
async def google_login(body: GoogleLogin, session: Session):
    info = await verify_google_credential(body.credential)
    return await _sign_in(session, info["sub"], info["email"], info.get("name", ""), info.get("picture", ""))


@router.post("/auth/dev", response_model=TokenOut)
async def dev_login(body: DevLogin, session: Session):
    if not get_settings().allow_dev_login:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return await _sign_in(session, f"dev:{body.email}", body.email, body.name, "")


@router.get("/auth/config")
async def auth_config():
    s = get_settings()
    return {"google_client_id": s.google_client_id, "dev_login": s.allow_dev_login}


@router.get("/account", response_model=Account)
async def get_account(user: CurrentUser, session: Session):
    await active_plan(session, user)  # repairs a stale active-plan pointer
    await session.commit()
    return account_of(user)


@router.put("/account/profile", response_model=Account)
async def update_profile(body: Profile, user: CurrentUser, session: Session):
    for k, v in body.model_dump().items():
        setattr(user, k, v)
    await session.commit()
    return account_of(user)


@router.put("/account/preferences", response_model=Account)
async def update_preferences(body: Preferences, user: CurrentUser, session: Session):
    for k, v in body.model_dump().items():
        setattr(user, k, v)
    await session.commit()
    return account_of(user)


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(user: CurrentUser, session: Session):
    uid = user.id
    plan_ids = list(await session.scalars(select(Plan.id).where(Plan.user_id == uid)))
    session.expunge_all()
    for pid in plan_ids:
        await plans_svc.delete_plan_rows(session, pid)  # one atomic script per plan
    await session.execute(delete(LlmConfig).where(LlmConfig.user_id == uid))
    await session.execute(delete(User).where(User.id == uid))
    await session.commit()
