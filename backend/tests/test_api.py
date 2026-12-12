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

from app import auth as auth_mod  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import auth as auth_router  # noqa: E402


@pytest.fixture
async def client():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


async def login(c, email="a@x.com"):
    r = await c.post("/api/auth/dev", json={"email": email, "name": "A"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_requires_auth(client):
    assert (await client.get("/api/plans")).status_code == 401


async def test_google_login(client, monkeypatch):
    async def fake(cred):
        return {"sub": "g1", "email": "g@x.com", "name": "G", "picture": "", "email_verified": True}

    monkeypatch.setattr(auth_router, "verify_google_credential", fake)
    r = await client.post("/api/auth/google", json={"credential": "x"})
    assert r.status_code == 200 and r.json()["user"]["email"] == "g@x.com"
    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["name"] == "G"
    assert auth_mod.create_token  # module imported


async def test_full_flow(client):
    h = await login(client)
    starters = (await client.get("/api/plans/starters")).json()
    assert starters[0]["key"] == "genai-interview-prep"

    plan = (await client.post("/api/plans/starters/genai-interview-prep", headers=h)).json()
    pid = plan["id"]
    dsa = next(t for t in plan["tracks"] if t["name"] == "DSA")
    assert len(plan["periods"]) == 1

    items = (await client.get(f"/api/plans/{pid}/items", headers=h)).json()
    assert len(items) == 33 and all(i["track_id"] for i in items)

    r = await client.patch(f"/api/items/{items[0]['id']}?today=2026-12-14", json={"done": True}, headers=h)
    assert r.json()["done"] and r.json()["done_at"] == "2026-12-14"

    r = await client.put(f"/api/plans/{pid}/logs/2026-12-12", json={"minutes": {dsa["id"]: 60, "bogus": 5}, "note": "hashing"}, headers=h)
    assert r.json()["minutes"] == {dsa["id"]: 60}
    await client.put(f"/api/plans/{pid}/logs/2026-12-13", json={"minutes": {dsa["id"]: 400}}, headers=h)

    card = (await client.post(f"/api/plans/{pid}/cards?today=2026-12-13", json={"title": "Two sum", "track_id": dsa["id"]}, headers=h)).json()
    assert card["next_review"] == "2026-12-14"
    card = (await client.post(f"/api/cards/{card['id']}/review", json={"result": "got", "today": "2026-12-14"}, headers=h)).json()
    assert card["step"] == 1 and card["next_review"] == "2026-12-17"
    card = (await client.post(f"/api/cards/{card['id']}/review", json={"result": "forgot", "today": "2026-12-17"}, headers=h)).json()
    assert card["step"] == 0 and card["next_review"] == "2026-12-18"

    s = (await client.get(f"/api/plans/{pid}/summary?today=2026-12-13", headers=h)).json()
    assert s["streak"] == 2 and s["hours_logged"] == 7.7 and s["items_done"] == 1
    assert s["total_days"] == 58 and len(s["heat"]) == 58
    assert next(d for d in s["heat"] if d["day"] == "2026-12-26")["special"]
    assert next(d for d in s["heat"] if d["day"] == "2026-12-13")["target"] == 360  # Sunday

    exp = (await client.get(f"/api/plans/{pid}/export", headers=h)).json()
    exp["plan"]["name"] = "Copy"
    copy = (await client.post("/api/plans/import", json=exp, headers=h)).json()
    assert copy["name"] == "Copy" and len((await client.get(f"/api/plans/{copy['id']}/items", headers=h)).json()) == 33

    body = exp["plan"] | {"tracks": [{"id": dsa["id"], "name": "DSA", "color": "#000000", "target_hours": 100}]}
    upd = (await client.put(f"/api/plans/{pid}", json=body, headers=h)).json()
    assert len(upd["tracks"]) == 1 and upd["tracks"][0]["id"] == dsa["id"]

    other = await login(client, "b@x.com")
    assert (await client.get(f"/api/plans/{pid}", headers=other)).status_code == 404
    assert (await client.delete(f"/api/items/{items[1]['id']}", headers=other)).status_code == 404

    assert (await client.delete(f"/api/plans/{pid}", headers=h)).status_code == 204
    assert len((await client.get("/api/plans", headers=h)).json()) == 1
