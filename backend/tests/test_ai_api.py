"""Create with AI endpoints, LLM config edits and routing rules, beyond the happy path in test_ai.py."""
import asyncio
import uuid

import httpx

from app.services import ai_planner, routing

from .test_ai import _key, _wait

TEXT = "Backend interviews in 6 weeks, 2 h weekdays, 5 h weekends."


async def _unblock():
    """Forget every per-minute or daily block, as if the limits had reset."""
    from sqlalchemy import update

    from app.db import SessionLocal
    from app.models import LlmStatus

    async with SessionLocal() as s:
        await s.execute(update(LlmStatus).values(limited_until=None))
        await s.commit()


async def _run(client, h, **extra):
    body = {"text": TEXT, "open_links": False, "web_search": False, "today": "2026-12-14"} | extra
    r = await client.post("/api/ai/runs", headers=h, json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def test_ready_and_kinds(client, login, fake):
    h = await login()
    r = (await client.get("/api/ai/ready", headers=h)).json()
    assert r == {"has_keys": False, "chain": [], "left_today": 0}

    # A rerank-only key can't write a plan.
    await _key(client, h, "cohere", "Rerank", "rr")
    assert not (await client.get("/api/ai/ready", headers=h)).json()["has_keys"]
    assert (await client.post("/api/ai/runs", headers=h, json={"text": "x"})).status_code == 400

    await _key(client, h, "groq", "gpt-oss-120b", "g")
    await _key(client, h, "gemini", "Gemini Flash", "m")
    r = (await client.get("/api/ai/ready", headers=h)).json()
    assert r["has_keys"] and [c["name"] for c in r["chain"]][0].startswith("Groq") and r["left_today"] > 0

    kinds = (await client.get("/api/ai/kinds")).json()
    assert {k["kind"] for k in kinds} >= {"Video", "Playlist", "Paid course", "PDF"}


async def test_run_validation_and_ownership(client, login, fake):
    h = await login()
    await _key(client, h)
    assert (await client.post("/api/ai/runs", headers=h, json={"text": ""})).status_code == 422
    assert (await client.post("/api/ai/runs", headers=h, json={"text": "x" * 8001})).status_code == 422
    run = await _wait(client, h, (await _run(client, h))["id"])
    assert run["status"] == "review", run["failure"]
    rid = run["id"]

    # Someone else can't see or touch it.
    other = await login("b@x.com")
    for method, path in [("get", ""), ("post", "/stop"), ("post", "/retry"), ("post", "/done")]:
        r = await getattr(client, method)(f"/api/ai/runs/{rid}{path}", headers=other)
        assert r.status_code == 404, (path, r.status_code)
    assert (await client.get("/api/ai/runs/latest", headers=other)).json() is None
    assert (await client.get(f"/api/ai/runs/{rid}", headers={})).status_code == 401

    # Actions that don't fit the run's state are refused.
    assert (await client.post(f"/api/ai/runs/{rid}/answer", headers=h, json={"step": "nope", "action": "skip"})).status_code == 409
    assert (await client.post(f"/api/ai/runs/{rid}/answer", headers=h, json={"step": "x", "action": "maybe"})).status_code == 422
    assert (await client.post(f"/api/ai/runs/{rid}/schedule", headers=h)).status_code == 409
    assert (await client.post(f"/api/ai/runs/{rid}/refine", headers=h, json={"ask": ""})).status_code == 422
    assert (await client.get("/api/ai/runs/latest", headers=h)).json()["id"] == rid


async def test_skip_a_signed_in_source(client, login, fake):
    h = await login()
    await _key(client, h)
    run = await _run(client, h, text=TEXT + " https://leetcode.com/problem-list/top/", open_links=True)
    run = await _wait(client, h, run["id"])
    assert run["status"] == "waiting"
    ask = next(t for t in run["trace"] if t["state"] == "ask")
    # An empty paste is refused; skipping drops the source and carries on.
    r = await client.post(f"/api/ai/runs/{run['id']}/answer", headers=h, json={"step": ask["id"], "action": "paste", "text": "  "})
    assert r.status_code == 422
    await client.post(f"/api/ai/runs/{run['id']}/answer", headers=h, json={"step": ask["id"], "action": "skip"})
    run = await _wait(client, h, run["id"], until=("review", "error"))
    assert run["status"] == "review"
    step = next(t for t in run["trace"] if t["id"] == ask["id"])
    assert step["state"] == "fail"
    assert not any(s["status"] == "Pasted" for s in run["result"]["sources"])
    # Answering twice is refused: the step is no longer waiting.
    r = await client.post(f"/api/ai/runs/{run['id']}/answer", headers=h, json={"step": ask["id"], "action": "skip"})
    assert r.status_code == 409


async def test_stop_keeps_sources_for_the_next_run(client, login, fake):
    h = await login()
    await _key(client, h)
    text = TEXT + " https://takeuforward.org/a2z https://leetcode.com/problem-list/top/"
    run = await _wait(client, h, (await _run(client, h, text=text, open_links=True))["id"])
    assert run["status"] == "waiting"
    r = (await client.post(f"/api/ai/runs/{run['id']}/stop", headers=h)).json()
    assert r["status"] == "stopped" and not r["live"]

    # A new run with the same text reuses the page read before: it isn't fetched again.
    fake.fetched.clear()
    run2 = await _wait(client, h, (await _run(client, h, text=text, open_links=True))["id"])
    assert run2["status"] == "waiting"
    assert "takeuforward.org" not in fake.fetched and "leetcode.com" in fake.fetched


async def test_retry_and_remove_source(client, login, fake):
    h = await login()
    await _key(client, h)
    fake.limits["groq"] = "rate"
    flows = (await client.get("/api/llm/routing", headers=h)).json()["flows"]
    await client.put("/api/llm/routing", headers=h, json={"flows": {"quick": flows["quick"] | {"final": "stop"}}})
    run = await _wait(client, h, (await _run(client, h))["id"])
    assert run["status"] == "error" and run["failure"]["kind"] == "error"
    # Only a run that ran out of daily requests can wait for a reset.
    assert (await client.post(f"/api/ai/runs/{run['id']}/schedule", headers=h)).status_code == 409

    del fake.limits["groq"]
    # Retrying straight away skips the model: it is paused for its per-minute limit.
    r = await client.post(f"/api/ai/runs/{run['id']}/retry", headers=h)
    run = await _wait(client, h, run["id"], until=("review", "error"))
    assert run["failure"]["exhausted"][0]["why"] == "Paused after hitting its per-minute limit"
    await _unblock()
    r = await client.post(f"/api/ai/runs/{run['id']}/retry", headers=h)
    assert r.status_code == 200
    run = await _wait(client, h, run["id"], until=("review", "error"))
    assert run["status"] == "review", run["failure"]

    url = "https://example.org/notes"
    r = await client.post(f"/api/ai/runs/{run['id']}/remove-source", headers=h, json={"url": url})
    assert r.status_code == 200
    assert all(s["url"] != url for s in r.json()["result"]["sources"])


async def test_recover_marks_old_runs(client, login, fake):
    from datetime import UTC, datetime, timedelta

    from app.db import SessionLocal
    from app.models import AiRun

    h = await login()
    await _key(client, h)
    run = await _wait(client, h, (await _run(client, h))["id"])
    async with SessionLocal() as s:
        r = await s.get(AiRun, uuid.UUID(run["id"]))
        r.status, r.updated_at = "running", datetime.now(UTC) - timedelta(hours=3)
        await s.commit()
    await ai_planner.recover()
    run = (await client.get(f"/api/ai/runs/{run['id']}", headers=h)).json()
    assert run["status"] == "error" and run["result"]  # work so far is kept


async def test_llm_config_edits(client, login, fake, monkeypatch):
    h = await login()
    cfg = await _key(client, h)
    listed = (await client.get("/api/llm/configs", headers=h)).json()
    assert listed[0]["status"]["state"] == "untested" and listed[0]["display"].startswith("Groq")
    assert (await client.post(f"/api/llm/configs/{cfg['id']}/test", headers=h)).json()["status"]["state"] == "ok"

    # Changing the name keeps the test result; a new key resets it.
    body = {"name": "renamed", "provider": "groq", "model": "gpt-oss-120b", "api_key": ""}
    r = (await client.put(f"/api/llm/configs/{cfg['id']}", headers=h, json=body)).json()
    assert r["name"] == "renamed" and r["status"]["state"] == "ok"
    r = (await client.put(f"/api/llm/configs/{cfg['id']}", headers=h, json=body | {"api_key": "another-key-456"})).json()
    assert r["status"]["state"] == "untested" and r["key_last4"] == "-456"

    # A key the provider refuses shows up as a failed test.
    def refuse(req):
        return httpx.Response(401, json={"error": {"message": "Invalid API key"}})

    from app.services import llm_client

    monkeypatch.setattr(llm_client, "TRANSPORT", httpx.MockTransport(refuse))
    r = (await client.post(f"/api/llm/configs/{cfg['id']}/test", headers=h)).json()
    assert r["status"]["state"] == "failed" and "refused" in r["status"]["note"]

    # Gemini's OpenAI-compatible endpoint sends errors as a list; that's a result, not a server error.
    def gemini_quota(req):
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json=[{"id": "x"}])
        return httpx.Response(429, json=[{"error": {"code": 429, "message": "You exceeded your current quota", "status": "RESOURCE_EXHAUSTED"}}])

    monkeypatch.setattr(llm_client, "TRANSPORT", httpx.MockTransport(gemini_quota))
    gem = await _key(client, h, "gemini", "Gemini Flash", "gem")
    r = await client.post(f"/api/llm/configs/{gem['id']}/test", headers=h)
    assert r.status_code == 200 and r.json()["status"]["note"] == "Key works · daily limit reached"

    # An overloaded model (Gemini's 503 "high demand") isn't a bad key.
    def busy(req):
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "models/gemini-flash-latest"}]})
        return httpx.Response(503, json=[{"error": {"code": 503, "message": "This model is currently experiencing high demand.", "status": "UNAVAILABLE"}}])

    monkeypatch.setattr(llm_client, "TRANSPORT", httpx.MockTransport(busy))
    st = (await client.post(f"/api/llm/configs/{gem['id']}/test", headers=h)).json()["status"]
    assert (st["state"], st["note"]) == ("limit", "Key works · model busy right now, try again later")

    # Anything stranger still answers 200 with a failed test.
    monkeypatch.setattr(llm_client, "TRANSPORT", httpx.MockTransport(lambda req: httpx.Response(200, text="<html>captive portal</html>")))
    r = await client.post(f"/api/llm/configs/{gem['id']}/test", headers=h)
    assert r.status_code == 200 and r.json()["status"]["state"] == "failed"
    await client.delete(f"/api/llm/configs/{gem['id']}", headers=h)

    other = await login("b@x.com")
    assert (await client.post(f"/api/llm/configs/{cfg['id']}/test", headers=other)).status_code == 404
    assert (await client.delete(f"/api/llm/configs/{cfg['id']}", headers=h)).status_code == 204
    assert (await client.get("/api/llm/configs", headers=h)).json() == []
    # Deleted keys drop out of the routing.
    flows = (await client.get("/api/llm/routing", headers=h)).json()["flows"]
    assert flows["plan"]["lanes"] == [[]]


async def test_routing_rules(client, login, fake):
    h = await login()
    g = await _key(client, h, "groq", "gpt-oss-120b", "g")
    rr = await _key(client, h, "cohere", "Rerank", "rr")
    out = (await client.get("/api/llm/routing", headers=h)).json()
    assert [j["key"] for j in out["jobs"]] == ["plan", "read", "quick", "embed"] and not out["saved"]
    assert out["flows"]["embed"]["lanes"][0][0]["config_id"] == rr["id"]
    assert out["defaults"]["plan"] == out["flows"]["plan"]

    # A rerank model can't go on a chat job, nor a chat model on search; bad values fall back.
    bad = {"strategy": "zigzag", "final": "explode", "threshold": "7",
           "lanes": [[{"config_id": rr["id"]}, {"config_id": g["id"]}, {"config_id": g["id"]}, {"config_id": "missing"}]]}
    out = (await client.put("/api/llm/routing", headers=h, json={"flows": {"plan": bad, "embed": bad}})).json()
    plan = out["flows"]["plan"]
    assert (plan["strategy"], plan["final"], plan["threshold"]) == ("order", "pause", "32")
    assert [n["config_id"] for n in plan["lanes"][0]] == [g["id"]]
    assert out["flows"]["embed"]["lanes"] == [[{"config_id": rr["id"], "conds": routing._node(rr["id"])["conds"], "share": 50}]]
    assert out["saved"]

    # Empty lanes are reported, and the size strategy always has two lanes.
    out = (await client.put("/api/llm/routing", headers=h, json={"flows": {"read": {"strategy": "size", "lanes": [[{"config_id": g["id"]}]]}}})).json()
    assert len(out["flows"]["read"]["lanes"]) == 2 and out["problems"]["read"]

    assert (await client.post("/api/llm/routing/test?job=nope", headers=h)).status_code == 404
    assert (await client.post("/api/llm/routing/test?job=embed", headers=h)).status_code == 400


async def test_scheduler_resumes_due_runs(client, login, fake, monkeypatch):
    """A scheduled run whose reset has passed is picked up by the scheduler loop."""
    from datetime import UTC, datetime, timedelta

    from app.db import SessionLocal
    from app.models import AiRun

    h = await login()
    await _key(client, h)
    fake.limits["groq"] = "daily"
    run = await _wait(client, h, (await _run(client, h))["id"])
    assert run["status"] == "scheduled"
    del fake.limits["groq"]
    async with SessionLocal() as s:
        r = await s.get(AiRun, uuid.UUID(run["id"]))
        r.resume_at = datetime.now(UTC) - timedelta(minutes=1)
        await s.commit()
    await _unblock()
    monkeypatch.setattr(ai_planner, "TICK", 0.01)
    stop = asyncio.Event()
    task = asyncio.create_task(ai_planner.scheduler(stop))
    try:
        run = await _wait(client, h, run["id"], until=("review", "error"))
    finally:
        stop.set()
        await asyncio.wait_for(task, 2)
    assert run["status"] == "review", run["failure"]
