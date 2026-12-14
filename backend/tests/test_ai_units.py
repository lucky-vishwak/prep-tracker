"""Pure helpers behind Create with AI: provider errors and resets, routing rules, page and search readers."""
import uuid
from datetime import UTC, datetime

import httpx
import pytest

from app.models import LlmConfig
from app.security import encrypt
from app.services import ai_tools, llm_client, routing
from app.services.llm_client import LlmError


def _cfg(provider: str, model: str) -> LlmConfig:
    return LlmConfig(id=uuid.uuid4(), user_id=uuid.uuid4(), provider=provider, model=model, extras={}, name=model,
                     key_cipher=encrypt("secret-key-123"), key_last4="-123", created_at=datetime.now(UTC))


def _resp(status: int, message: str, headers: dict | None = None) -> httpx.Response:
    return httpx.Response(status, json={"error": {"message": message}}, headers=headers or {})


@pytest.mark.parametrize(("status", "message", "reason", "starts"), [
    (429, "Rate limit reached for requests per day (RPD)", "daily", "Daily limit reached"),
    (429, "You exceeded your current quota", "daily", "Daily limit reached"),
    (429, "Rate limit reached, try again in 2s", "rate", "Rate limited"),
    (403, "free-models-per-day limit", "daily", "Daily limit reached"),
    (401, "Invalid API key", "error", "The key was refused"),
    (403, "Forbidden", "error", "The key was refused"),
    (404, "model not found", "error", "Model not found"),
    (500, "boom", "error", "Busy (500)"),
    (503, "This model is currently experiencing high demand.", "error", "Busy (503)"),
    (400, "bad request", "error", "400"),
])
def test_provider_errors_are_classified(status, message, reason, starts):
    e = llm_client._fail(_resp(status, message))
    assert e.reason == reason and e.message.startswith(starts)


@pytest.mark.parametrize("body", [
    [{"error": {"code": 429, "message": "You exceeded your current quota", "status": "RESOURCE_EXHAUSTED"}}],  # Gemini
    {"error": "You exceeded your current quota"},
    {"message": "You exceeded your current quota"},
    {"detail": {"message": "You exceeded your current quota"}},
    "You exceeded your current quota",
])
def test_provider_error_bodies_of_any_shape(body):
    e = llm_client._fail(httpx.Response(429, json=body))
    assert e.reason == "daily" and e.message == "Daily limit reached (429): You exceeded your current quota"


def test_odd_error_bodies_never_crash():
    for body in ([], {}, [1, 2], None, 42, {"error": None}):
        assert llm_client._fail(httpx.Response(500, json=body)).reason == "error"
    assert llm_client._fail(httpx.Response(502, text="<html>Bad gateway</html>")).message == "Busy (502): <html>Bad gateway</html>"


def test_retry_after_header():
    assert llm_client._fail(_resp(429, "slow down", {"retry-after": "7"})).retry_after == 7


def test_parse_json_tolerates_fences_and_chatter():
    assert llm_client.parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert llm_client.parse_json('Sure! Here it is: {"a": {"b": 2}} Hope that helps.') == {"a": {"b": 2}}
    for bad in ("no json here", "[1, 2]", "{broken"):
        with pytest.raises(LlmError) as exc:
            llm_client.parse_json(bad)
        assert exc.value.reason == "bad"


def test_reset_times_follow_each_provider():
    now = datetime(2026, 12, 14, 20, 0, tzinfo=UTC)  # 12:00 in California
    assert llm_client.next_reset("groq", now) == datetime(2026, 12, 15, 0, 0, tzinfo=UTC)
    assert llm_client.next_reset("gemini", now) == datetime(2026, 12, 15, 8, 0, tzinfo=UTC)  # Pacific midnight
    assert llm_client.next_reset("cohere", now) == datetime(2027, 1, 1, 0, 0, tzinfo=UTC)
    assert llm_client.period("cohere", now) == "2026-12"
    # 02:00 UTC is still the previous day in California.
    assert llm_client.period("gemini", datetime(2026, 12, 15, 2, 0, tzinfo=UTC)) == "2026-12-14"


def test_resolve_picks_the_live_model_id():
    t = llm_client.target(_cfg("groq", "gpt-oss-120b"))
    assert llm_client.resolve(t, ["openai/gpt-oss-20b", "openai/gpt-oss-120b"]) == "openai/gpt-oss-120b"


# ---------- routing ----------


def test_default_flows_put_groq_first_and_rerank_on_search():
    gem, groq, rr = _cfg("gemini", "Gemini Flash"), _cfg("groq", "gpt-oss-120b"), _cfg("cohere", "Rerank")
    flows = routing.default_flows([gem, rr, groq])
    assert [n["config_id"] for n in flows["plan"]["lanes"][0]] == [str(groq.id), str(gem.id)]
    assert [n["config_id"] for n in flows["embed"]["lanes"][0]] == [str(rr.id)]
    assert all(not routing.problems(f) for k, f in flows.items())


def test_shares_scale_to_100():
    flow = {"strategy": "spread", "lanes": [[{"share": 10}, {"share": 10}, {"share": 20}]]}
    assert [n["share"] for n in routing.normalise_shares(flow)["lanes"][0]] == [25, 25, 50]
    flow = {"strategy": "spread", "lanes": [[{"share": 0}, {"share": 0}, {"share": 0}]]}
    assert sum(n["share"] for n in routing.normalise_shares(flow)["lanes"][0]) == 100
    assert routing.problems({"strategy": "spread", "lanes": [[{"share": 30}]]}) == ["Shares add up to 30%. They are scaled to 100% when saved."]


def test_spread_order_follows_shares():
    a, b = routing._node("a", share=75), routing._node("b", share=25)
    firsts = [routing._spread_order(("u", "quick"), [a, b])[0]["config_id"] for _ in range(8)]
    assert firsts.count("a") == 6 and firsts.count("b") == 2


# ---------- web tools ----------
BING = """<html><body><ol><li><h2><a href="https://example.org/agents">Agents course</a></h2>
<p>Free course on agents.</p></li><li><h2><a href="https://www.bing.com/ck/a?x">ad</a></h2></li></ol></body></html>"""


async def test_web_search_falls_back_to_bing(monkeypatch):
    def handler(req: httpx.Request):
        if "duckduckgo" in req.url.host:
            return httpx.Response(202, text="<html>please wait</html>")  # DuckDuckGo's anti-bot page
        return httpx.Response(200, text=BING)

    monkeypatch.setattr(ai_tools, "TRANSPORT", httpx.MockTransport(handler))
    rows = await ai_tools.web_search("free agents course")
    assert rows == [{"url": "https://example.org/agents", "title": "Agents course", "snippet": "Free course on agents."}]


async def test_web_search_survives_network_errors(monkeypatch):
    def handler(req):
        raise httpx.ConnectError("no network")

    monkeypatch.setattr(ai_tools, "TRANSPORT", httpx.MockTransport(handler))
    assert await ai_tools.web_search("anything") == []


async def test_fetch_page_reports_failures_and_sign_in(monkeypatch):
    pages = {
        "gone.org": httpx.Response(404, text="not found"),
        "wall.org": httpx.Response(401, text="<html><title>Members</title></html>"),
    }

    def handler(req: httpx.Request):
        if req.url.host == "down.org":
            raise httpx.ConnectTimeout("slow")
        return pages[req.url.host]

    monkeypatch.setattr(ai_tools, "TRANSPORT", httpx.MockTransport(handler))
    assert (await ai_tools.fetch_page("https://gone.org/x")).status == "failed"
    assert (await ai_tools.fetch_page("https://down.org/x")).status == "failed"
    assert (await ai_tools.fetch_page("https://wall.org/x")).status == "sign_in"


PLAYLIST = """<html><meta name="title" content="Neural Networks: Zero to Hero"><script>var ytInitialData = {"contents": [
{"playlistVideoRenderer": {"videoId": "v1", "title": {"runs": [{"text": "Micrograd"}]}, "lengthSeconds": "8700"}},
{"playlistVideoRenderer": {"videoId": "v2", "title": {"simpleText": "Makemore"}, "lengthSeconds": "3600"}}]};</script></html>"""


async def test_playlist_lists_videos(monkeypatch):
    monkeypatch.setattr(ai_tools, "TRANSPORT", httpx.MockTransport(lambda req: httpx.Response(200, text=PLAYLIST)))
    p = await ai_tools.open_source("https://www.youtube.com/playlist?list=PL1")
    assert p.title == "Neural Networks: Zero to Hero" and p.minutes == 205
    assert [v["title"] for v in p.videos] == ["Micrograd", "Makemore"]

    monkeypatch.setattr(ai_tools, "TRANSPORT", httpx.MockTransport(lambda req: httpx.Response(200, text="<html></html>")))
    assert (await ai_tools.open_source("https://www.youtube.com/playlist?list=PL1")).status == "failed"


def test_read_pdf():
    from io import BytesIO

    from pypdf import PdfWriter

    buf = BytesIO()
    w = PdfWriter()
    w.add_blank_page(200, 200)
    w.add_metadata({"/Title": "Syllabus"})
    w.write(buf)
    assert ai_tools.read_pdf("https://x.org/s.pdf", buf.getvalue()).title == "Syllabus"
    assert ai_tools.read_pdf("https://x.org/s.pdf", b"not a pdf").status == "failed"


def test_link_kinds():
    assert ai_tools.kind_of("https://www.youtube.com/watch?v=abc")[0] == "Video"
    assert ai_tools.kind_of("https://youtu.be/abc")[0] == "Video"
    assert ai_tools.kind_of("https://www.youtube.com/playlist?list=PL1")[0] == "Playlist"
    assert ai_tools.kind_of("https://x.org/book.pdf")[0] == "PDF"
    assert ai_tools.host_of("https://www.leetcode.com/x") == "leetcode.com"
