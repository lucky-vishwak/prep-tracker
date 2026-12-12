import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..deps import CurrentUser, Session, owned_llm
from ..models import LlmConfig
from ..schemas.llm import LlmIn, LlmOut
from ..security import encrypt
from ..services import llm_catalog

router = APIRouter(prefix="/api/llm", tags=["llm"])


def _out(c: LlmConfig) -> LlmOut:
    return LlmOut(id=c.id, name=c.name, provider=c.provider, model=c.model, extras=c.extras, key_last4=c.key_last4,
                  limit=llm_catalog.limit_for(c.provider, c.extras), created_at=c.created_at)


def _clean(body: LlmIn) -> dict[str, str]:
    try:
        return llm_catalog.validate(body.provider, body.model, body.extras)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc


@router.get("/providers")
async def providers():
    return llm_catalog.PROVIDERS


@router.get("/configs", response_model=list[LlmOut])
async def list_configs(user: CurrentUser, session: Session):
    rows = await session.scalars(select(LlmConfig).where(LlmConfig.user_id == user.id).order_by(LlmConfig.created_at))
    return [_out(c) for c in rows]


@router.post("/configs", response_model=LlmOut, status_code=status.HTTP_201_CREATED)
async def create_config(body: LlmIn, user: CurrentUser, session: Session):
    extras = _clean(body)
    key = body.api_key.strip()
    if len(key) < 8:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Paste the full API key")
    cfg = LlmConfig(user_id=user.id, name=body.name.strip(), provider=body.provider, model=body.model, extras=extras,
                    key_cipher=encrypt(key), key_last4=key[-4:])
    session.add(cfg)
    await session.commit()
    await session.refresh(cfg)
    return _out(cfg)


@router.put("/configs/{config_id}", response_model=LlmOut)
async def update_config(config_id: uuid.UUID, body: LlmIn, user: CurrentUser, session: Session):
    cfg = await owned_llm(session, config_id, user)
    cfg.extras = _clean(body)
    cfg.name, cfg.provider, cfg.model = body.name.strip(), body.provider, body.model
    if key := body.api_key.strip():
        cfg.key_cipher, cfg.key_last4 = encrypt(key), key[-4:]
    await session.commit()
    await session.refresh(cfg)
    return _out(cfg)


@router.delete("/configs/{config_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_config(config_id: uuid.UUID, user: CurrentUser, session: Session):
    await session.delete(await owned_llm(session, config_id, user))
    await session.commit()
