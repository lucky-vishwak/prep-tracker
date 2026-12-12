"""Database engine for Turso (libSQL).

Turso speaks SQLite, so the app uses SQLAlchemy's async SQLite dialect
(`sqlite+aiosqlite`). For Turso, each connection is a libSQL connection
wrapped by aiosqlite, which runs it on its own worker thread — so every
query is awaited and nothing blocks the event loop.

- TURSO_DATABASE_URL set   -> remote Turso database (libsql://...)
- otherwise                -> local SQLite file from DATABASE_URL (dev/tests)
"""
from collections.abc import AsyncIterator

import aiosqlite
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import get_settings


class Base(DeclarativeBase):
    pass


class _LibsqlConnection:
    """libSQL's connection is sqlite3-compatible except for create_function,
    which SQLAlchemy calls to register REGEXP. We don't use REGEXP, so no-op it."""

    def __init__(self, conn):
        self._conn = conn

    def __getattr__(self, name):
        return getattr(self._conn, name)

    def create_function(self, *args, **kwargs):
        return None


def make_engine(database_url: str | None = None, turso_url: str | None = None, turso_token: str | None = None):
    s = get_settings()
    turso_url = s.turso_database_url if turso_url is None else turso_url
    turso_token = s.turso_auth_token if turso_token is None else turso_token

    if turso_url:
        import libsql  # imported lazily so local dev/tests don't need it

        def connect():
            return _LibsqlConnection(libsql.connect(turso_url, auth_token=turso_token))

        async def async_creator():
            return await aiosqlite.Connection(connect, iter_chunk_size=64)

        eng = create_async_engine("sqlite+aiosqlite://", async_creator=async_creator, pool_pre_ping=True,
                                  pool_recycle=300)
    else:
        eng = create_async_engine(database_url or s.database_url)

    @event.listens_for(eng.sync_engine, "connect")
    def _fk_on(dbapi_conn, _):
        # SQLite only enforces ON DELETE CASCADE / SET NULL with this pragma.
        cur = dbapi_conn.cursor()
        try:
            cur.execute("PRAGMA foreign_keys=ON")
        finally:
            cur.close()

    return eng


engine = make_engine()
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


async def create_tables(eng=None) -> None:
    from . import models  # noqa: F401  register models

    async with (eng or engine).begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
