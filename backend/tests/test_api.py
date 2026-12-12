from app import security
from app.routers import account as account_router


async def test_requires_auth(client):
    assert (await client.get("/api/plans")).status_code == 401


async def test_google_login_and_preferences(client, monkeypatch):
    async def fake(_):
        return {"sub": "g1", "email": "g@x.com", "name": "G", "picture": "", "email_verified": True}

    monkeypatch.setattr(account_router, "verify_google_credential", fake)
    r = await client.post("/api/auth/google", json={"credential": "x"})
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    acc = r.json()["account"]
    assert acc["profile"]["display_name"] == "G" and acc["preferences"]["theme"] == "system"

    prefs = acc["preferences"] | {"theme": "dark", "density": "compact"}
    assert (await client.put("/api/account/preferences", json=prefs, headers=h)).json()["preferences"]["theme"] == "dark"
    prof = acc["profile"] | {"current_role": "SDE-II", "years_experience": 3}
    assert (await client.put("/api/account/profile", json=prof, headers=h)).json()["profile"]["years_experience"] == 3
    assert (await client.put("/api/account/preferences", json=prefs | {"theme": "neon"}, headers=h)).status_code == 422


async def _create_from_template(client, h, start="2026-12-12"):
    draft = (await client.get(f"/api/templates/genai-interview-prep?start={start}")).json()
    r = await client.post("/api/plans?today=2026-12-13", json=draft, headers=h)
    assert r.status_code == 201, r.text
    return r.json(), draft


async def test_templates(client):
    cards = (await client.get("/api/templates")).json()
    assert cards[0] | {} == cards[0] and (cards[0]["items"], cards[0]["sub_items"], cards[0]["days"]) == (33, 24, 58)
    shifted = (await client.get("/api/templates/genai-interview-prep?start=2027-01-01")).json()
    assert shifted["start"] == "2027-01-01" and shifted["custom_days"][0]["start"] == "2027-01-14"


async def test_plan_lifecycle(client, login):
    h = await login()
    card, draft = await _create_from_template(client, h)
    pid = card["id"]
    assert card["active"] and (card["items_total"], card["total_days"]) == (33, 58)
    assert (await client.get("/api/account", headers=h)).json()["active_plan_id"] == pid

    # board: three levels, sources, cascade ticking
    board = (await client.get(f"/api/plans/{pid}/board", headers=h)).json()
    dsa = next(g for g in board["groups"] if g["track"] == "DSA")
    bs = next(i for i in dsa["items"] if i["title"] == "Binary search")
    assert bs["subs_total"] == 11 and bs["src"].startswith("https://")
    rotated = next(c for c in bs["children"] if c["children"])
    r = await client.patch(f"/api/items/{rotated['id']}", json={"done": True}, headers=h)
    assert r.json()["done"] and r.json()["subs_done"] == 2
    leaf = next(c for c in bs["children"] if not c["children"])
    await client.patch(f"/api/items/{leaf['id']}", json={"done": True}, headers=h)
    bs = next(i for i in next(g for g in (await client.get(f"/api/plans/{pid}/board", headers=h)).json()["groups"] if g["track"] == "DSA")["items"] if i["title"] == "Binary search")
    assert bs["subs_done"] == 4 and not bs["done"]
    assert (await client.patch(f"/api/items/{bs['id']}", json={"done": True}, headers=h)).json()["subs_done"] == 11

    # logs + dashboard
    tracks = board["tracks"]
    await client.put(f"/api/plans/{pid}/logs/2026-12-12", json={"minutes": {tracks[0]["id"]: 200, "bogus": 9}, "note": "arrays"}, headers=h)
    await client.put(f"/api/plans/{pid}/logs/2026-12-13", json={"minutes": {tracks[1]["id"]: 120}}, headers=h)
    log = (await client.get(f"/api/plans/{pid}/logs/2026-12-12", headers=h)).json()
    assert log["minutes"] == {tracks[0]["id"]: 200} and log["target"] == 360
    dash = (await client.get(f"/api/plans/{pid}/dashboard?today=2026-12-13", headers=h)).json()
    assert dash["streak"] == 2 and dash["plan"]["hours_logged"] == 5.3 and dash["target_today"] == 360
    assert dash["next_custom"]["label"] == "Leave break" and len(dash["heat"]) == 58
    assert dash["due_soon"][0]["title"].startswith("Karpathy Zero to Hero") and dash["due_soon"][0]["next_sub"] == "Part 1: bigram model"

    # revision: scheduled on Wed/Sun, rotating tasks, mark done, kept across edits
    rv = (await client.get(f"/api/plans/{pid}/revision?today=2026-12-20", headers=h)).json()
    assert rv["is_today"] and rv["topics"][0]["title"].startswith("Karpathy Zero to Hero") and rv["topics"][0]["kind"] == "new"
    assert len(rv["topics"][0]["tasks"]) == 3 and rv["upcoming"][0]["day"] == "2026-12-23"
    eid = rv["topics"][0]["entry_id"]
    assert (await client.patch(f"/api/revision/{eid}?today=2026-12-20", json={"done": True}, headers=h)).json()["done"]
    early = (await client.get(f"/api/plans/{pid}/revision?today=2026-12-14&early=true", headers=h)).json()
    assert early["session_day"] == "2026-12-20" and not early["is_today"] and early["topics"][0]["done"]

    # edit keeps item ids, done state and revision progress
    full = (await client.get(f"/api/plans/{pid}/draft", headers=h)).json()
    full["name"] = "Renamed"
    full["groups"][0]["items"].append({"title": "New topic", "due": "2027-01-05", "src": "https://example.com"})
    assert (await client.put(f"/api/plans/{pid}?today=2026-12-13", json=full, headers=h)).json()["name"] == "Renamed"
    again = (await client.get(f"/api/plans/{pid}/revision?today=2026-12-20", headers=h)).json()
    assert again["topics"][0]["done"]
    bs2 = next(i for g in (await client.get(f"/api/plans/{pid}/board", headers=h)).json()["groups"] for i in g["items"] if i["title"] == "Binary search")
    assert bs2["id"] == bs["id"] and bs2["done"]

    bad = full | {"groups": [{"name": "x", "track_index": 9, "items": []}]}
    assert (await client.put(f"/api/plans/{pid}", json=bad, headers=h)).status_code == 422

    # duplicate, activate, delete
    dup = (await client.post(f"/api/plans/{pid}/duplicate", headers=h)).json()
    assert dup["name"] == "Renamed (copy)" and not dup["active"] and dup["items_total"] == 34
    assert (await client.post(f"/api/plans/{dup['id']}/activate", headers=h)).json()["active"]
    assert [c["active"] for c in (await client.get("/api/plans", headers=h)).json()] == [True, False]
    assert (await client.delete(f"/api/plans/{dup['id']}", headers=h)).status_code == 204
    assert (await client.get("/api/account", headers=h)).json()["active_plan_id"] == pid

    # other users can't touch it
    other = await login("b@x.com")
    assert (await client.get(f"/api/plans/{pid}/board", headers=other)).status_code == 404
    assert (await client.patch(f"/api/items/{bs['id']}", json={"done": False}, headers=other)).status_code == 404
    assert (await client.patch(f"/api/revision/{eid}", json={"done": False}, headers=other)).status_code == 404


async def test_preview_endpoint(client):
    draft = (await client.get("/api/templates/genai-interview-prep")).json()
    s = (await client.post("/api/revision/preview", json=draft)).json()
    assert s["revision_days"] > 10 and s["topics"] == 33 and s["budget_note"]


async def test_llm_configs(client, login):
    h = await login()
    providers = (await client.get("/api/llm/providers")).json()
    assert [p["key"] for p in providers] == ["gemini", "groq", "openrouter", "nvidia", "cohere"]

    body = {"name": "Groq agents", "provider": "groq", "model": "gpt-oss-120b", "api_key": "gsk_abcdefgh7Fq2"}
    c = (await client.post("/api/llm/configs", json=body, headers=h)).json()
    assert c["key_last4"] == "7Fq2" and c["limit"] == "30 requests/min, 1,000/day" and "api_key" not in c

    from app.db import SessionLocal
    from app.models import LlmConfig
    async with SessionLocal() as s:
        row = await s.get(LlmConfig, __import__("uuid").UUID(c["id"]))
        assert row.key_cipher != body["api_key"] and security.decrypt(row.key_cipher) == body["api_key"]

    assert (await client.post("/api/llm/configs", json=body | {"model": "gpt-9"}, headers=h)).status_code == 422
    nv = {"name": "NIM", "provider": "nvidia", "model": "Other NIM model", "api_key": "nvapi-12345678"}
    assert "Model ID is required" in (await client.post("/api/llm/configs", json=nv, headers=h)).text
    orr = {"name": "OR", "provider": "openrouter", "model": "Gemma 4 (:free)", "api_key": "sk-or-12345678", "extras": {"credits": "ten", "model_id": "ignored"}}
    o = (await client.post("/api/llm/configs", json=orr, headers=h)).json()
    assert o["limit"] == "20 requests/min, 1,000/day" and o["extras"] == {"credits": "ten"}

    upd = (await client.put(f"/api/llm/configs/{c['id']}", json=body | {"name": "Groq fast", "api_key": ""}, headers=h)).json()
    assert upd["name"] == "Groq fast" and upd["key_last4"] == "7Fq2"
    assert len((await client.get("/api/llm/configs", headers=h)).json()) == 2
    assert (await client.delete(f"/api/llm/configs/{c['id']}", headers=await login("b@x.com"))).status_code == 404
    assert (await client.delete(f"/api/llm/configs/{c['id']}", headers=h)).status_code == 204


async def test_migrates_v1_database():
    """A database from the first release (with a `cards` table) is rebuilt on startup."""
    from sqlalchemy import text

    from app.db import engine, migrate

    async with engine.begin() as conn:
        await conn.execute(text("DROP TABLE IF EXISTS schema_meta"))
        await conn.execute(text("CREATE TABLE IF NOT EXISTS cards (id TEXT)"))
    await migrate()
    async with engine.connect() as conn:
        names = {r[0] for r in await conn.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))}
        assert "cards" not in names and {"items", "revision_entries", "llm_configs"} <= names
        assert (await conn.execute(text("SELECT version FROM schema_meta"))).scalar() == 2
    await engine.dispose()  # close the driver's worker threads so the test run can exit
