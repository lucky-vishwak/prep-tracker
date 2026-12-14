"""Plan writes must never depend on ON DELETE actions or on rows being checked at statement end.

Turso's server rejected a save that plain SQLite accepted. These triggers make SQLite as strict as
possible: every insert checks its parent row at once, and deleting a parent that still has children fails.
"""
from sqlalchemy import text

from app.db import engine

# (child table, column, parent table)
REFS = [
    ("plans", "user_id", "users"), ("tracks", "plan_id", "plans"), ("custom_days", "plan_id", "plans"),
    ("board_groups", "plan_id", "plans"), ("board_groups", "track_id", "tracks"), ("items", "plan_id", "plans"),
    ("items", "group_id", "board_groups"), ("items", "parent_id", "items"), ("day_logs", "plan_id", "plans"),
    ("revision_entries", "plan_id", "plans"), ("revision_entries", "item_id", "items"), ("llm_configs", "user_id", "users"),
]


async def _strict():
    async with engine.begin() as conn:
        for i, (child, col, parent) in enumerate(REFS):
            await conn.execute(text(
                f"CREATE TRIGGER IF NOT EXISTS strict_ins_{i} BEFORE INSERT ON {child} WHEN NEW.{col} IS NOT NULL "
                f"AND NOT EXISTS (SELECT 1 FROM {parent} WHERE id = NEW.{col}) "
                f"BEGIN SELECT RAISE(ABORT, 'strict: {child}.{col} has no parent'); END"))
            await conn.execute(text(
                f"CREATE TRIGGER IF NOT EXISTS strict_del_{i} BEFORE DELETE ON {parent} "
                f"WHEN EXISTS (SELECT 1 FROM {child} WHERE {col} = OLD.id) "
                f"BEGIN SELECT RAISE(ABORT, 'strict: {parent} row still used by {child}.{col}'); END"))


async def _relax():
    async with engine.begin() as conn:
        for i in range(len(REFS)):
            await conn.execute(text(f"DROP TRIGGER IF EXISTS strict_ins_{i}"))
            await conn.execute(text(f"DROP TRIGGER IF EXISTS strict_del_{i}"))


async def test_plan_writes_go_parent_first(client, login):
    await _strict()
    try:
        await _flow(client, login)
    finally:
        await _relax()


async def _flow(client, login):
    h = await login()
    d = (await client.get("/api/templates/genai-interview-prep?start=2026-12-14", headers=h)).json()
    r = await client.post("/api/plans", json=d, headers=h)
    assert r.status_code in (200, 201), r.text
    pid = r.json()["id"]
    d = (await client.get(f"/api/plans/{pid}/draft", headers=h)).json()
    # tick something, then edit: drop a track, add a brand-new track + group with nested subs
    item = d["groups"][0]["items"][0]
    await client.patch(f"/api/items/{item['id']}", json={"done": True}, headers=h)
    d["tracks"].pop(1)
    for g in d["groups"]:
        if g["track_index"] == 1:
            g["track_index"] = None
        elif g["track_index"] == 2:
            g["track_index"] = 1
    d["tracks"].append({"id": None, "name": "New", "color": "#123456", "target_hours": 5})
    d["groups"].append({"id": None, "name": "G", "track_index": 2, "items": [
        {"id": None, "title": "T", "src": "", "due": "2026-12-20", "subs": [
            {"id": None, "title": "S", "src": "", "due": None, "subs": [{"id": None, "title": "SS", "src": "", "due": None, "subs": []}]}]}]})
    d["groups"][0]["items"][0]["subs"].append({"id": None, "title": "new sub", "src": "", "due": None, "subs": []})
    d["groups"].pop(1)
    r = await client.put(f"/api/plans/{pid}", json=d, headers=h)
    assert r.status_code == 200, r.text
    r = await client.put(f"/api/plans/{pid}", json=(await client.get(f"/api/plans/{pid}/draft", headers=h)).json(), headers=h)
    assert r.status_code == 200, r.text
    r = await client.post(f"/api/plans/{pid}/duplicate", headers=h)
    assert r.status_code in (200, 201), r.text
    await client.put(f"/api/plans/{pid}/logs/2026-12-14", json={"minutes": {}, "note": "x"}, headers=h)
    r = await client.delete(f"/api/plans/{pid}", headers=h)
    assert r.status_code == 204, r.text
    r = await client.post("/api/llm/configs", json={"name": "k", "provider": "groq", "model": "openai/gpt-oss-120b",
                                                    "extras": {}, "api_key": "gsk_12345678"}, headers=h)
    r = await client.delete("/api/account", headers=h)
    assert r.status_code == 204, r.text
