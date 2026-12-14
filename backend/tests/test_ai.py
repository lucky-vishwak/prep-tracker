"""Create with AI and model routing, with every provider and web page faked by an httpx.MockTransport."""
import asyncio
import json

import httpx
import pytest

from app.services import ai_tools, llm_client, routing

PAGE = """<html><head><title>Striver's A2Z DSA Sheet</title></head><body>
<h1>Striver's A2Z DSA Course</h1><h2>Step 3: Arrays</h2><p>Two sum. Kadane's algorithm. Majority element.</p>
<h2>Step 4: Binary search</h2><p>Lower bound. Search in rotated array.</p>""" + "<p>Practice problems and notes. </p>" * 120 + "</body></html>"
SIGN_IN = "<html><head><title>Sign in - LeetCode</title></head><body><h1>Sign in</h1><p>Please log in to view this list.</p></body></html>"
VIDEO = """<html><script>var ytInitialPlayerResponse = {"videoDetails": {"title": "Let's build GPT", "lengthSeconds": "3600",
"shortDescription": "0:00 Intro\\n10:00 Tokenizer\\n40:00 Attention"}, "captions": {}};</script></html>"""
DDG = """<html><body><div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Frag">Free RAG course</a>
<a class="result__snippet">Learn retrieval augmented generation.</a></div></body></html>"""


def answer_for(system: str) -> dict:
    if "pull out the facts" in system:
        return {"goal": "GenAI interviews", "plan_name": "GenAI prep", "start": "2026-12-14", "end": "2027-02-07",
                "weekday_minutes": 150, "weekend_minutes": 360, "days_off": [{"label": "Leave", "start": "2026-12-25", "end": "2027-01-03", "minutes": 600}],
                "tracks": [{"name": "DSA", "share": 50}, {"name": "AI", "share": 50}], "revision_wanted": True, "revision_weekdays": [],
                "free_only": True, "already_knows": ["Python"], "wants": ["RAG"], "thought": "Got it.", "chips": ["Goal: GenAI interviews"]}
    if "turn one study source" in system:
        return {"title": "A2Z sheet", "track": "DSA", "paid": False, "partial": False,
                "topics": [{"title": "Arrays", "minutes": 300, "subs": [{"title": "Two sum", "src": ""}, {"title": "Kadane", "src": ""}]},
                           {"title": "Binary search", "minutes": 200, "subs": []}], "thought": "Kept arrays and search.", "result": "Read 2 steps."}
    if "List web searches" in system:
        return {"queries": ["free RAG course"], "thought": "RAG isn't covered."}
    if "draft the board" in system or "change a study-plan board" in system:
        return {"groups": [{"name": "DSA: A2Z", "track": "DSA", "items": [{"title": "Arrays", "src": "", "minutes": 300, "subs": [{"title": "Two sum"}]},
                                                                           {"title": "Binary search", "minutes": 200}]},
                           {"name": "AI phase 1", "track": "AI", "items": [{"title": "Let's build GPT", "minutes": 240, "subs": [{"title": "Tokenizer"}]},
                                                                           {"title": "RAG basics", "minutes": 120}]}],
                "assumptions": ["Python basics are left out."], "thought": "Basics first.", "result": "2 groups."}
    return {"ok": True}


class Fake:
    """Answers LLM calls and page fetches; `limits` makes a provider answer 429."""

    def __init__(self):
        self.limits: dict[str, str] = {}
        self.calls: list[str] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        host, url = req.url.host, str(req.url)
        if req.method == "POST" and ("chat" in req.url.path):
            provider = "groq" if "groq" in host else "gemini" if "googleapis" in host else "openrouter"
            self.calls.append(provider)
            if provider in self.limits:
                msg = "Rate limit reached for requests per day (RPD)" if self.limits[provider] == "daily" else "Rate limit reached, try again"
                return httpx.Response(429, json={"error": {"message": msg}})
            system = json.loads(req.content)["messages"][0]["content"]
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer_for(system))}}]})
        if url.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "openai/gpt-oss-120b"}, {"id": "gemini-flash-latest"}]})
        if "duckduckgo" in host:
            return httpx.Response(200, text=DDG)
        if "youtube.com" in host:
            return httpx.Response(200, text=VIDEO)
        if "leetcode" in host:
            return httpx.Response(200, text=SIGN_IN)
        return httpx.Response(200, text=PAGE, headers={"content-type": "text/html"})


@pytest.fixture
def fake(monkeypatch):
    f = Fake()
    t = httpx.MockTransport(f)
    monkeypatch.setattr(llm_client, "TRANSPORT", t)
    monkeypatch.setattr(ai_tools, "TRANSPORT", t)
    routing._SPREAD.clear()
    return f


async def _key(client, h, provider="groq", model="gpt-oss-120b", name="k"):
    r = await client.post("/api/llm/configs", headers=h, json={"name": name, "provider": provider, "model": model, "api_key": "secret-key-123"})
    assert r.status_code == 201, r.text
    return r.json()


async def _wait(client, h, run_id, until=("review", "error", "waiting", "scheduled"), tries=300):
    for _ in range(tries):
        r = (await client.get(f"/api/ai/runs/{run_id}", headers=h)).json()
        if r["status"] in until:
            return r
        await asyncio.sleep(0.02)
    raise AssertionError(f"run stuck at {r['status']}: {r['trace']}")


async def test_key_test_resolves_model_and_counts(client, login, fake):
    h = await login()
    cfg = await _key(client, h)
    r = (await client.post(f"/api/llm/configs/{cfg['id']}/test", headers=h)).json()
    assert r["status"]["state"] == "ok" and r["usage"]["used"] == 1 and r["usage"]["limit"] == 1000
    fake.limits["groq"] = "daily"
    r = (await client.post(f"/api/llm/configs/{cfg['id']}/test", headers=h)).json()
    assert r["status"]["note"] == "Key works · daily limit reached" and r["usage"]["out_until"]


async def test_routing_falls_back_and_skips_spent_models(client, login, fake):
    h = await login()
    await _key(client, h, "groq", "gpt-oss-120b", "groq")
    await _key(client, h, "gemini", "Gemini Flash", "gem")
    flows = (await client.get("/api/llm/routing", headers=h)).json()["flows"]
    assert len(flows["plan"]["lanes"][0]) == 2 and flows["embed"]["lanes"] == [[]]

    fake.limits["groq"] = "daily"
    t = (await client.post("/api/llm/routing/test?job=plan", headers=h)).json()
    assert t["ok"] and [a["outcome"] for a in t["attempts"]] == ["daily", "ok"]
    fake.calls.clear()
    t = (await client.post("/api/llm/routing/test?job=plan", headers=h)).json()
    assert [a["outcome"] for a in t["attempts"]] == ["skipped", "ok"] and fake.calls == ["gemini"]

    # A rate limit with the "Rate limit" condition turned off stops instead of moving on.
    flows["read"]["lanes"][0][0]["conds"]["daily"] = False
    await client.put("/api/llm/routing", headers=h, json={"flows": {"read": flows["read"]}})
    fake.limits["gemini"] = "rate"
    t = (await client.post("/api/llm/routing/test?job=read", headers=h)).json()
    assert not t["ok"]


async def test_spread_and_size_strategies(client, login, fake):
    h = await login()
    a = await _key(client, h, "groq", "gpt-oss-120b", "a")
    b = await _key(client, h, "gemini", "Gemini Flash", "b")
    spread = {"strategy": "spread", "final": "pause", "threshold": "32",
              "lanes": [[{"config_id": a["id"], "share": 30}, {"config_id": b["id"], "share": 30}]]}
    out = (await client.put("/api/llm/routing", headers=h, json={"flows": {"quick": spread}})).json()
    assert [n["share"] for n in out["flows"]["quick"]["lanes"][0]] == [50, 50]
    fake.calls.clear()
    for _ in range(4):
        await client.post("/api/llm/routing/test?job=quick", headers=h)
    assert sorted(fake.calls) == ["gemini", "gemini", "groq", "groq"]

    lane = {"strategy": "size", "threshold": "8", "lanes": [[{"config_id": b["id"]}], [{"config_id": a["id"]}]]}
    out = (await client.put("/api/llm/routing", headers=h, json={"flows": {"quick": lane}})).json()
    assert routing.pick_lane(out["flows"]["quick"], 100)[0]["config_id"] == a["id"]
    assert routing.pick_lane(out["flows"]["quick"], 40_000)[0]["config_id"] == b["id"]


async def test_create_with_ai_end_to_end(client, login, fake):
    h = await login()
    assert (await client.post("/api/ai/runs", headers=h, json={"text": "x"})).status_code == 400
    await _key(client, h, "groq", "gpt-oss-120b", "groq")
    await _key(client, h, "gemini", "Gemini Flash", "gem")
    text = ("GenAI interviews in 8 weeks, 2.5 h weekdays, 6 h weekends. https://takeuforward.org/a2z "
            "https://leetcode.com/problem-list/top/ https://www.youtube.com/watch?v=abc")
    run = (await client.post("/api/ai/runs", headers=h, json={"text": text, "today": "2026-12-14", "pace": "2"})).json()
    run = await _wait(client, h, run["id"])
    assert run["status"] == "waiting"
    ask = next(t for t in run["trace"] if t["state"] == "ask")
    assert ask["ask"]["host"] == "leetcode.com"
    r = await client.post(f"/api/ai/runs/{run['id']}/answer", headers=h, json={"step": ask["id"], "action": "paste", "text": "Two sum\nValid parentheses"})
    assert r.status_code == 200
    run = await _wait(client, h, run["id"], until=("review", "error"))
    assert run["status"] == "review", run["failure"]
    video = next(t for t in run["trace"] if t.get("video"))
    assert [c["study"] for c in video["chapters"]] == ["20 m", "1 h", "40 m"]
    kinds = [t["kind"] for t in run["trace"]]
    assert kinds[0] == "read" and kinds[-3:] == ["board", "rev", "fit"] and "search" in kinds
    res = run["result"]
    assert [t["name"] for t in res["draft"]["tracks"]] == ["DSA", "AI", "Revision"]
    assert all(i["due"] for g in res["draft"]["groups"] for i in g["items"]) and res["stats"]["revision_days"] > 0
    assert any(s["status"] == "Pasted" for s in res["sources"]) and any(s["status"] == "Searched" for s in res["sources"])

    # Refine redoes only the board: no page is fetched again.
    fake.calls.clear()
    await client.post(f"/api/ai/runs/{run['id']}/refine", headers=h, json={"ask": "Lighter weekends"})
    run = await _wait(client, h, run["id"], until=("review", "error"))
    assert run["status"] == "review" and fake.calls == ["groq"]

    # The draft saves as a plan, AI tags included.
    r = await client.post("/api/plans?today=2026-12-14", headers=h, json=run["result"]["draft"])
    assert r.status_code == 201, r.text
    board = (await client.get(f"/api/plans/{r.json()['id']}/board", headers=h)).json()
    assert all(i["ai"] for g in board["groups"] for i in g["items"])
    await client.post(f"/api/ai/runs/{run['id']}/done", headers=h)
    assert (await client.get("/api/ai/runs/latest", headers=h)).json() is None


async def test_out_of_requests_keeps_work(client, login, fake):
    h = await login()
    await _key(client, h, "groq", "gpt-oss-120b", "groq")
    fake.limits["groq"] = "daily"
    run = (await client.post("/api/ai/runs", headers=h, json={"text": "Backend interviews in 6 weeks", "open_links": False, "web_search": False})).json()
    run = await _wait(client, h, run["id"])
    # Reading the description is a quick-replies job, whose default is to finish when the first limit resets.
    assert run["status"] == "scheduled" and run["failure"]["kind"] == "limits" and run["resume_at"]
    assert run["failure"]["exhausted"][0]["name"] == "Groq · gpt-oss-120b" and run["failure"]["reset"]

    # With "Pause and tell me", the run stops at the error screen and can be scheduled from there.
    flows = (await client.get("/api/llm/routing", headers=h)).json()["flows"]
    await client.put("/api/llm/routing", headers=h, json={"flows": {"quick": flows["quick"] | {"final": "pause"}}})
    run = (await client.post("/api/ai/runs", headers=h, json={"text": "Backend interviews in 6 weeks", "open_links": False, "web_search": False})).json()
    run = await _wait(client, h, run["id"])
    assert run["status"] == "error" and run["failure"]["kind"] == "limits"
    r = (await client.post(f"/api/ai/runs/{run['id']}/schedule", headers=h)).json()
    assert r["status"] == "scheduled" and r["resume_at"]


def test_parsers():
    p = ai_tools.read_html("https://x.org", PAGE)
    assert p.title.startswith("Striver") and "Step 3: Arrays" in p.outline
    assert ai_tools.looks_signed_out("https://leetcode.com/accounts/login/", ai_tools.read_html("u", SIGN_IN))
    assert ai_tools.chapters_from_description("0:00 Intro\n10:00 Tokenizer\n40:00 Attention", 3600)[1] == {"at": "10:00", "title": "Tokenizer", "minutes": 30}
    assert ai_tools.kind_of("https://www.udemy.com/course/x")[0] == "Paid course"
    assert ai_tools.links_in("see https://a.org/x, and https://a.org/x.") == ["https://a.org/x"]


async def test_migrates_v2_to_v3():
    from sqlalchemy import text

    from app.db import engine, migrate

    await migrate()
    async with engine.begin() as conn:
        await conn.execute(text("DROP TABLE IF EXISTS items"))
        await conn.execute(text("CREATE TABLE items (id CHAR(32) PRIMARY KEY, title VARCHAR(500))"))
        await conn.execute(text("UPDATE schema_meta SET version = 2"))
    await migrate()
    async with engine.connect() as conn:
        cols = {r[1] for r in await conn.execute(text("PRAGMA table_info(items)"))}
        assert "ai" in cols
        assert (await conn.execute(text("SELECT version FROM schema_meta"))).scalar() == 3
    async with engine.begin() as conn:
        await conn.execute(text("DROP TABLE items"))
    await engine.dispose()
