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


SCHEMA_VERSION = 3
# Tables from schema v1 that v2 replaced or reshaped. v1 only ever held test data.
_V1_TABLES = ["cards", "special_periods", "items", "tracks", "day_logs", "plans", "users"]


async def migrate(eng=None) -> None:
    """Bring the database to SCHEMA_VERSION, then create any missing tables."""
    from sqlalchemy import text

    from . import models  # noqa: F401  register models

    eng = eng or engine
    async with eng.begin() as conn:
        await conn.execute(text("CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)"))
        version = (await conn.execute(text("SELECT MAX(version) FROM schema_meta"))).scalar()
        if version is None:
            has_v1 = (await conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='cards'"))).first()
            version = 1 if has_v1 else SCHEMA_VERSION
    if version < 2:
        # PRAGMA foreign_keys is ignored inside a transaction, so set it before any write starts one.
        async with eng.connect() as conn:
            await conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
            for table in _V1_TABLES:
                await conn.execute(text(f'DROP TABLE IF EXISTS "{table}"'))
            await conn.commit()
            await conn.exec_driver_sql("PRAGMA foreign_keys=ON")
    if version == 2:
        # v3: items.ai marks topics made by Create with AI. New tables come from create_all below.
        async with eng.begin() as conn:
            cols = {r[1] for r in (await conn.execute(text("PRAGMA table_info(items)"))).all()}
            if cols and "ai" not in cols:
                await conn.execute(text("ALTER TABLE items ADD COLUMN ai BOOLEAN NOT NULL DEFAULT 0"))
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("DELETE FROM schema_meta"))
        await conn.execute(text("INSERT INTO schema_meta (version) VALUES (:v)"), {"v": SCHEMA_VERSION})
