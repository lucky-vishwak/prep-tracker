import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .config import get_settings
from .db import SessionLocal, engine, migrate
from .routers import account, ai, llm, plans, progress
from .services import ai_planner


@asynccontextmanager
async def lifespan(app: FastAPI):
    await migrate()
    await ai_planner.recover()
    stop = asyncio.Event()
    ticker = asyncio.create_task(ai_planner.scheduler(stop))
    yield
    stop.set()
    await ticker
    await engine.dispose()


app = FastAPI(title="Prep Tracker API", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
for r in (account.router, ai.router, llm.router, plans.router, progress.router):
    app.include_router(r)


@app.get("/api/health")
async def health():
    async with SessionLocal() as session:
        await session.execute(text("SELECT 1"))
    return {"status": "ok"}
