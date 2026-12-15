"""A plan save must reach the database as ONE script, so Turso never holds a long write transaction open."""
import aiosqlite


def _big_draft(n_items: int = 40, subs: int = 15) -> dict:
    items = [{"title": f"Topic {i}", "due": "2027-01-10", "src": "", "subs": [
        {"title": f"Problem {i}.{j}", "src": "https://leetcode.com/problems/two-sum/", "subs": [{"title": f"Note {i}.{j}"}]}
        for j in range(subs)]} for i in range(n_items)]
    return {"name": "Big plan", "start": "2026-12-12", "end": "2027-02-07", "weekday_minutes": 165, "weekend_minutes": 375,
            "revision_weekdays": [0, 1, 2, 3, 4, 5, 6],
            "tracks": [{"name": "DSA", "target_hours": 150}, {"name": "Revision", "target_hours": 44}],
            "custom_days": [{"label": "Leave", "start": "2026-12-25", "end": "2027-01-03", "minutes": 645}],
            "groups": [{"name": "DSA", "track_index": 0, "items": items}]}


async def test_big_plan_saves_in_one_script(client, login, monkeypatch):
    h = await login()
    calls = []
    real = aiosqlite.Connection.executescript

    async def counting(self, sql):
        calls.append(sql)
        return await real(self, sql)

    monkeypatch.setattr(aiosqlite.Connection, "executescript", counting)
    r = await client.post("/api/plans", json=_big_draft(), headers=h)
    assert r.status_code == 201, r.text
    assert len(calls) == 1 and calls[0].startswith("BEGIN;") and calls[0].rstrip().endswith("COMMIT;")
    pid = r.json()["id"]
    assert r.json()["active"] and r.json()["items_total"] == 40

    draft = (await client.get(f"/api/plans/{pid}/draft", headers=h)).json()
    leaf = draft["groups"][0]["items"][0]["subs"][0]["subs"][0]
    assert (await client.patch(f"/api/items/{leaf['id']}", json={"done": True}, headers=h)).status_code == 200
    draft["name"] = "Big plan, edited"
    calls.clear()
    r = await client.put(f"/api/plans/{pid}", json=draft, headers=h)
    assert r.status_code == 200 and len(calls) == 1
    board = (await client.get(f"/api/plans/{pid}/board", headers=h)).json()
    first = board["groups"][0]["items"][0]
    assert first["subs_done"] >= 1, "done state survives an edit"

    assert (await client.delete(f"/api/plans/{pid}", headers=h)).status_code == 204
    assert (await client.get("/api/plans", headers=h)).json() == []
