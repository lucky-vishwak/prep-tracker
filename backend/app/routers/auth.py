from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..auth import CurrentUser, Session, create_token, verify_google_credential
from ..config import get_settings
from ..models import User
from ..schemas import DevLogin, GoogleLogin, TokenOut, UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])


async def _upsert(session, sub: str, email: str, name: str, picture: str) -> User:
    user = await session.scalar(select(User).where(User.google_sub == sub))
    if user is None:
        user = User(google_sub=sub, email=email, name=name, picture=picture)
        session.add(user)
    else:
        user.email, user.name, user.picture = email, name, picture
    await session.commit()
    await session.refresh(user)
    return user


@router.post("/google", response_model=TokenOut)
async def google_login(body: GoogleLogin, session: Session):
    info = await verify_google_credential(body.credential)
    user = await _upsert(session, info["sub"], info["email"], info.get("name", ""), info.get("picture", ""))
    return TokenOut(access_token=create_token(user.id), user=UserOut.model_validate(user))


@router.post("/dev", response_model=TokenOut)
async def dev_login(body: DevLogin, session: Session):
    if not get_settings().allow_dev_login:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    user = await _upsert(session, f"dev:{body.email}", body.email, body.name, "")
    return TokenOut(access_token=create_token(user.id), user=UserOut.model_validate(user))


@router.get("/config")
async def auth_config():
    s = get_settings()
    return {"google_client_id": s.google_client_id, "dev_login": s.allow_dev_login}


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser):
    return user
