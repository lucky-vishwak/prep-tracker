import os

# Runs on a local SQLite file by default. Set TEST_TURSO_URL (a libsql:// URL plus
# TURSO_AUTH_TOKEN, or a local path) to run the same tests through the libSQL driver.
os.environ.update(
    DATABASE_URL="sqlite+aiosqlite:///./test.db",
    TURSO_DATABASE_URL=os.environ.get("TEST_TURSO_URL", ""),
    ALLOW_DEV_LOGIN="true",
    JWT_SECRET="test-secret-that-is-at-least-32-bytes-long",
    GOOGLE_CLIENT_ID="cid",
)

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
async def client():
    from sqlalchemy import text

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.execute(text("DROP TABLE IF EXISTS schema_meta"))
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


@pytest.fixture
def login(client):
    async def _login(email: str = "a@x.com") -> dict:
        r = await client.post("/api/auth/dev", json={"email": email, "name": "A"})
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _login


@pytest.fixture
def fake(monkeypatch):
    """Every LLM provider and web page answered by tests.test_ai.Fake instead of the network."""
    import httpx

    from app.services import ai_tools, llm_client, routing

    from .test_ai import Fake

    f = Fake()
    t = httpx.MockTransport(f)
    monkeypatch.setattr(llm_client, "TRANSPORT", t)
    monkeypatch.setattr(ai_tools, "TRANSPORT", t)
    routing._SPREAD.clear()
    return f
