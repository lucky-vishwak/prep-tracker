"""Create with AI: turns a description and links into a plan draft, one visible step at a time.

A run lives in the ai_runs table. The pipeline runs as an asyncio task and saves the run after every step, so the
drawer can poll it, close and reopen, or pick it up again after the server restarts. What each source gave is cached
on the run, so stopping, refining and resuming never read a source twice.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified

from ..db import SessionLocal
from ..models import AiRun, LlmStatus, User
from ..schemas.plans import CustomDayDraft, GroupDraft, ItemDraft, PlanDraft, TrackDraft
from . import ai_tools, llm_client, plans
from .llm_client import LlmError
from .routing import AllFailed, Router

log = logging.getLogger(__name__)
MAX_TEXT = 8000
COLORS = ["#2b59ff", "#e0620b", "#8e3ccb", "#0e7c9b", "#b8860b", "#c41a10"]
REVISION_COLOR = "#0f8a68"
PACE_WORDS = {"1": "just watching", "1.5": "with notes", "2": "coding along"}
ISO_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

# Live tasks and the answers they wait for, by run id. A restart loses them; the run's saved state picks up again.
_TASKS: dict[uuid.UUID, asyncio.Task] = {}
_ANSWERED: dict[uuid.UUID, asyncio.Event] = {}


# ---------- small helpers ----------
def _now() -> datetime:
    return datetime.now(UTC)


def _d(s, default: date) -> date:
    try:
        return date.fromisoformat(str(s)[:10])
    except (TypeError, ValueError):
        return default


def _int(v, default: int, lo: int = 0, hi: int = 1440) -> int:
    try:
        return max(lo, min(hi, int(round(float(v)))))
    except (TypeError, ValueError):
        return default


def fmt_m(m: int) -> str:
    h, r = divmod(int(m), 60)
    return (f"{h} h" + (f" {r} m" if r else "")) if h else f"{r} m"


def study(minutes: float, pace: str) -> int:
    k = float(pace or 2)
    return max(5, int(round(minutes * k / 5)) * 5)


def day_minutes(d: date, weekday: int, weekend: int, custom: list[dict]) -> int:
    for c in custom:
        if c["start"] <= d <= c["end"]:
            return c["minutes"]
    return weekend if d.weekday() >= 5 else weekday


def available_minutes(start: date, end: date, weekday: int, weekend: int, custom: list[dict]) -> int:
    total, d = 0, start
    while d <= end:
        total += day_minutes(d, weekday, weekend, custom)
        d += timedelta(days=1)
    return total


def _custom(draft_days: list) -> list[dict]:
    return [{"start": c.start, "end": c.end, "minutes": c.minutes} for c in draft_days]


# ---------- prompts ----------
FACTS_PROMPT = """You read a study-plan request and pull out the facts a planner needs. Today is {today} ({weekday}).
Answer with one JSON object, no prose:
{{"goal": "what they prepare for, short", "plan_name": "a short plan name",
 "start": "YYYY-MM-DD (today if not said)", "end": "YYYY-MM-DD (work it out from a length like '8 weeks'; null if unknown)",
 "weekday_minutes": number or null, "weekend_minutes": number or null,
 "days_off": [{{"label": "Leave", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "minutes": minutes a day then (0 if fully off)}}],
 "tracks": [{{"name": "DSA", "share": percent of study time}}],
 "revision_wanted": true/false, "revision_weekdays": [ISO weekday numbers 0=Mon..6=Sun the user named, else []],
 "free_only": true/false, "already_knows": ["skills they say they know"], "wants": ["topics they want that no link covers"],
 "thought": "one or two sentences on what you understood, in first person",
 "chips": ["5 to 8 short facts, e.g. 'Goal: backend interviews', '12 Dec – 7 Feb, 8 weeks', '2.5 h weekdays · 6 h weekends'"]}}
Hours like "2.5 hours" become 150 minutes. Don't invent dates the text doesn't imply."""

READ_PROMPT = """You turn one study source into board topics for a plan. The plan: {goal}. Tracks: {tracks}.
{free}The person {knows}
Source: {url}
Answer with one JSON object, no prose:
{{"title": "the source's name", "track": "one of the track names", "paid": true/false, "partial": true/false (only part of it was readable),
 "topics": [{{"title": "topic", "minutes": study minutes, "subs": [{{"title": "sub-item, e.g. a problem, lecture or chapter", "src": "link if the page gives one, else ''"}}]}}],
 "thought": "one or two sentences, first person, on how you sized and trimmed it",
 "result": "one short sentence: what you read and what you kept"}}
Keep it to what fits the person's time: at most 15 topics and 8 sub-items each, most important first. Estimate minutes honestly
(about 20 min per DSA problem, the real length for lectures)."""

SEARCH_PROMPT = """A study plan for: {goal}. Its sources cover: {covered}. The person also wants: {wants}.
{free}List web searches (at most 3) that would find good sources for what is still missing, or none if the sources already cover it.
Answer with one JSON object: {{"queries": ["..."], "thought": "one or two sentences, first person"}}"""

BOARD_PROMPT = """You draft the board for a study plan. Plan: {goal}, {start} to {end}. Study time: {time}.
Tracks and their study-hour targets: {tracks}.
{free}What the sources gave (title, track, topics with minutes and sub-items):
{sources}
{wants}
Order topics so foundations come first and related sources sit next to each other. Put each topic in a group (a heading such as
"AI phase 1: LLM fundamentals" or "DSA: Striver A2Z") that belongs to one track. Keep the source's sub-items. Drop topics that don't
fit the hours. Mark nothing as done.
Answer with one JSON object, no prose:
{{"groups": [{{"name": "...", "track": "track name", "items": [{{"title": "...", "src": "link or ''", "minutes": number,
  "subs": [{{"title": "...", "src": "link or ''", "subs": []}}]}}]}}],
 "assumptions": ["each choice you made that the person didn't state"],
 "thought": "two sentences, first person, on how you ordered and sized it",
 "result": "one short sentence: tracks, groups, topics, sub-items"}}"""

REFINE_PROMPT = """You change a study-plan board the person already has. Do only what they ask; keep everything else as it is.
Their request: "{ask}"
Plan: {start} to {end}. Study time: {time}. Tracks: {tracks}.
Current board:
{board}
Answer with the whole board in the same JSON shape:
{{"groups": [{{"name": "...", "track": "track name", "items": [{{"title": "...", "src": "...", "minutes": number, "subs": [...]}}]}}],
 "weekday_minutes": number or null, "weekend_minutes": number or null,
 "assumptions": ["what you assumed"], "thought": "one or two sentences, first person", "result": "one short sentence on what changed"}}"""


class Pipeline:
    def __init__(self, run_id: uuid.UUID, refine: str = ""):
        self.run_id, self.refine = run_id, refine
        self.session = None
        self.run: AiRun | None = None
        self.router: Router | None = None
        self.started = time.monotonic()

    # ----- run state -----
    async def save(self) -> None:
        # The JSON columns are edited in place, which SQLAlchemy can't see: mark them changed.
        for col in ("trace", "sources", "facts", "result", "failure"):
            flag_modified(self.run, col)
        self.run.requests = (self.run.requests or 0) + (self.router.requests if self.router else 0) - self._counted
        self._counted = self.router.requests if self.router else 0
        await self.session.commit()

    def step(self, sid: str) -> dict:
        return next(t for t in self.run.trace if t["id"] == sid)

    def set_step(self, sid: str, **kw) -> dict:
        t = self.step(sid)
        t.update(kw)
        return t

    async def start_step(self, sid: str, thought: str = "") -> float:
        self.set_step(sid, state="running", thought=thought, started=_now().isoformat())
        await self.save()
        return time.monotonic()

    async def end_step(self, sid: str, t0: float, **kw) -> None:
        kw.setdefault("state", "ok")
        self.set_step(sid, took=max(1, round(time.monotonic() - t0)), **kw)
        await self.save()

    async def on_event(self, e: dict) -> None:
        cur = next((t for t in self.run.trace if t["state"] == "running"), None)
        if e["type"] == "request" and cur is not None:
            cur["model"], cur["color"] = e["model"], e["color"]
        elif e["type"] == "switch":
            why = {"rate": "hit its per-minute limit", "daily": "is out of requests for today", "timeout": "didn't answer in time",
                   "error": "returned an error", "bad": "gave an answer that wasn't usable"}.get(e["reason"], "failed")
            row = {"id": f"route{uuid.uuid4().hex[:6]}", "kind": "route", "title": "Switched model", "state": "warn", "took": 0,
                   "result": f"{e['from']} {why}. Moved to {e['to']}, next in your routing."}
            i = self.run.trace.index(cur) if cur is not None else len(self.run.trace)
            self.run.trace.insert(i, row)
        await self.save()

    async def ask(self, prompt_job: str, messages: list[dict], validate=None, max_tokens: int = 4096) -> dict:
        reply = await self.router.call(prompt_job, messages, validate=validate, max_tokens=max_tokens, timeout=45)
        return reply.data

    # ----- the steps -----
    def plan_steps(self) -> list[dict]:
        inp, rows = self.run.input, []
        rows.append({"id": "read", "kind": "read", "title": "Read your description"})
        if inp.get("open_links", True):
            for i, url in enumerate(self.links()):
                rows.append({"id": f"src{i}", "kind": "source", "title": f"Open {ai_tools.host_of(url)}", "url": url})
        if inp.get("web_search", True):
            rows.append({"id": "search", "kind": "search", "title": "Search for what is missing"})
        rows += [{"id": "board", "kind": "board", "title": "Draft tracks and the board"},
                 {"id": "rev", "kind": "rev", "title": "Work out revision"},
                 {"id": "fit", "kind": "fit", "title": "Check it fits"}]
        for r in rows:
            r.setdefault("state", "waiting")
        return rows

    def links(self) -> list[str]:
        off = set(self.run.input.get("off_links") or [])
        return [u for u in ai_tools.links_in(self.run.input.get("text", "")) if u not in off]

    async def facts(self) -> None:
        cached = self.run.facts or {}
        t0 = await self.start_step("read", "Looking for the goal, the dates, how much time you have each day and anything you are away for.")
        if cached.get("text") == self.run.input.get("text"):
            await self.end_step("read", t0, thought=cached.get("thought", ""), result="Understood the goal, dates and daily time (kept from before).",
                                chips=cached.get("chips", []))
            return
        today = _d(self.run.input.get("today"), date.today())

        def check(d: dict) -> dict:
            if not isinstance(d.get("goal"), str):
                raise LlmError("bad", "No goal in the answer")
            return d

        data = await self.ask("quick", [{"role": "system", "content": FACTS_PROMPT.format(today=today.isoformat(), weekday=today.strftime("%A"))},
                                        {"role": "user", "content": self.run.input["text"][:MAX_TEXT]}], validate=check, max_tokens=1500)
        start = _d(data.get("start"), today)
        end = _d(data.get("end"), start + timedelta(days=55))
        if end <= start:
            end = start + timedelta(days=55)
        if (end - start).days > 730:
            end = start + timedelta(days=730)
        wd = _int(data.get("weekday_minutes"), 120) if data.get("weekday_minutes") is not None else 120
        we = _int(data.get("weekend_minutes"), 300) if data.get("weekend_minutes") is not None else 300
        days_off = []
        for c in data.get("days_off") or []:
            s, e = _d(c.get("start"), start), _d(c.get("end"), start)
            if e < s:
                s, e = e, s
            days_off.append({"label": str(c.get("label") or "Days off")[:100], "start": s.isoformat(), "end": e.isoformat(),
                             "minutes": _int(c.get("minutes"), 0)})
        tracks = [{"name": str(t.get("name"))[:60], "share": _int(t.get("share"), 0, 0, 100)} for t in (data.get("tracks") or []) if t.get("name")]
        tracks = [t for t in tracks if t["name"].strip().lower() != "revision"][:5]
        defaults = []
        if data.get("weekday_minutes") is None or data.get("weekend_minutes") is None:
            defaults.append("Daily time wasn't given, so weekdays get 2 h and weekends 5 h.")
        weekdays = sorted({int(x) for x in (data.get("revision_weekdays") or []) if str(x).isdigit() and 0 <= int(x) <= 6})
        self.run.facts = {
            "text": self.run.input["text"], "goal": data.get("goal", "")[:200], "plan_name": str(data.get("plan_name") or data.get("goal") or "My plan")[:120],
            "start": start.isoformat(), "end": end.isoformat(), "weekday_minutes": wd, "weekend_minutes": we, "days_off": days_off,
            "tracks": tracks, "revision_wanted": bool(data.get("revision_wanted", True)), "revision_weekdays": weekdays,
            "free_only": bool(data.get("free_only")), "already_knows": [str(x)[:80] for x in (data.get("already_knows") or [])][:10],
            "wants": [str(x)[:120] for x in (data.get("wants") or [])][:10], "defaults": defaults,
            "thought": str(data.get("thought") or "")[:400], "chips": [str(c)[:80] for c in (data.get("chips") or [])][:8],
        }
        await self.end_step("read", t0, thought=self.run.facts["thought"], result="Understood the goal, dates and daily time.",
                            chips=self.run.facts["chips"])

    def _track_line(self) -> str:
        return ", ".join(f"{t['name']} ({t['share']}%)" for t in self.run.facts["tracks"]) or "work them out from the goal"

    async def read_source(self, sid: str, url: str) -> None:
        pace = str(self.run.input.get("pace") or "2")
        cache = self.run.sources.get(url)
        host = ai_tools.host_of(url)
        if cache and cache.get("state") in ("ok", "warn", "fail") and cache.get("pace", pace) == pace:
            t0 = await self.start_step(sid, f"Opening {host}.")
            await self.end_step(sid, t0, **{k: cache.get(k) for k in ("page_title", "outline", "chapters", "vid_len", "vid_meta", "thought")},
                                result=cache.get("result", "") + " (read before)", state=cache.get("state", "ok"))
            return
        t0 = await self.start_step(sid, f"Opening {host} and reading the headings and the main text.")
        page = await ai_tools.open_source(url)
        self.set_step(sid, page_title=page.title, outline=page.outline[:8], kind_label=ai_tools.kind_of(url)[0])
        if page.kind == "video" and page.status == "ok":
            await self._video(sid, url, page, pace, t0)
            return
        if page.kind == "playlist" and page.status == "ok":
            await self._playlist(sid, url, page, pace, t0)
            return
        if page.status == "sign_in" or (cache or {}).get("answer"):
            await self._signed_out(sid, url, page, t0)
            return
        if page.status == "failed":
            res = f"Couldn't read it: {page.note} Skipped."
            self.run.sources[url] = {"state": "fail", "result": res, "topics": [], "title": page.title or host, "status": "Couldn't read"}
            await self.end_step(sid, t0, state="fail", result=res, thought=page.note)
            return
        await self._summarise(sid, url, page, t0)

    async def _summarise(self, sid: str, url: str, page: ai_tools.Page, t0: float, searched: bool = False) -> dict:
        f = self.run.facts
        body = f"Title: {page.title}\nHeadings: {' | '.join(page.outline[:60])}\n\n{page.text[:12000]}"
        prompt = READ_PROMPT.format(goal=f["goal"], tracks=self._track_line(), url=url,
                                    free="They want free courses only. " if f.get("free_only") else "",
                                    knows=("already knows " + ", ".join(f["already_knows"]) + ".") if f.get("already_knows") else "didn't say what they know.")

        def check(d: dict) -> dict:
            if not isinstance(d.get("topics"), list):
                raise LlmError("bad", "No topics in the answer")
            return d

        data = await self.ask("read", [{"role": "system", "content": prompt}, {"role": "user", "content": body}], validate=check, max_tokens=3000)
        topics = _clean_topics(data.get("topics"), url)
        paid, partial = bool(data.get("paid")), bool(data.get("partial"))
        state = "warn" if partial or (paid and f.get("free_only")) else "ok"
        res = str(data.get("result") or f"Read it and kept {len(topics)} topics.")[:300]
        if paid and f.get("free_only"):
            res += " It's paid and you said free only, so it is marked optional."
        entry = {"state": state, "result": res, "topics": topics, "title": str(data.get("title") or page.title or ai_tools.host_of(url))[:200],
                 "track": str(data.get("track") or ""), "paid": paid, "partial": partial, "page_title": page.title, "outline": page.outline[:8],
                 "thought": str(data.get("thought") or "")[:400], "status": "Searched" if searched else ("Partly read" if partial else "Read")}
        self.run.sources[url] = entry
        if sid:
            await self.end_step(sid, t0, state=state, result=res, thought=entry["thought"])
        return entry

    async def _video(self, sid: str, url: str, page: ai_tools.Page, pace: str, t0: float) -> None:
        k = float(pace)
        rows = page.chapters or [{"at": "0:00", "title": page.title or "Video", "minutes": max(1, page.minutes)}]
        chapters = [{"at": c["at"], "title": c["title"], "len": f"{c['minutes']} m", "study": fmt_m(study(c["minutes"], pace))} for c in rows]
        total = sum(study(c["minutes"], pace) for c in rows)
        length = fmt_m(page.minutes)
        h, m = divmod(page.minutes, 60)
        topic = {"title": page.title or "Video", "src": url, "minutes": total,
                 "subs": [{"title": c["title"], "src": "", "subs": []} for c in rows] if len(rows) > 1 else []}
        caps = "captions on" if page.captions else "no captions"
        thought = (f"It's {length} with {len(rows)} chapter{'s' if len(rows) != 1 else ''}"
                   f"{' and captions, so I read the transcript to see what each chapter teaches' if page.captions else ''}. "
                   f"At {k:g}× its length for {PACE_WORDS.get(pace, '')}, it needs about {fmt_m(total)}"
                   f"{', so each chapter becomes a sub-item' if len(rows) > 1 else ''}.")
        res = f"{len(rows)} chapter{'s' if len(rows) != 1 else ''} as sub-items, about {fmt_m(total)} of study at {k:g}×."
        state = "ok" if page.captions else "warn"
        if not page.captions:
            res += " No captions, so it's planned from the title and chapters: check it."
        self.run.sources[url] = {"state": state, "result": res, "topics": [topic], "title": page.title, "track": "", "page_title": page.title,
                                 "outline": [], "chapters": chapters, "vid_len": f"{h}:{m:02d}:00", "vid_meta": f"{length} · {len(rows)} chapters · {caps}",
                                 "thought": thought, "status": "Read", "pace": pace, "video": True}
        await self.end_step(sid, t0, state=state, result=res, thought=thought, chapters=chapters, video=True,
                            vid_len=f"{h}:{m:02d}:00", vid_meta=f"{length} · {len(rows)} chapters · {caps}")

    async def _playlist(self, sid: str, url: str, page: ai_tools.Page, pace: str, t0: float) -> None:
        vids = page.videos[:40]
        topics = [{"title": v["title"], "src": v["url"], "minutes": study(v["minutes"] or 15, pace), "subs": []} for v in vids]
        total = sum(t["minutes"] for t in topics)
        res = f"{len(page.videos)} videos, about {fmt_m(page.minutes)}. Added as {len(topics)} topics, about {fmt_m(total)} of study at {float(pace):g}×."
        thought = f"The playlist has {len(page.videos)} videos. I read each one's length and planned it at {float(pace):g}× for {PACE_WORDS.get(pace, '')}."
        self.run.sources[url] = {"state": "ok", "result": res, "topics": topics, "title": page.title, "track": "", "page_title": page.title,
                                 "outline": page.outline[:8], "thought": thought, "status": "Read", "pace": pace}
        await self.end_step(sid, t0, result=res, thought=thought)

    async def _signed_out(self, sid: str, url: str, page: ai_tools.Page, t0: float) -> None:
        host = ai_tools.host_of(url)
        cache = self.run.sources.get(url) or {}
        answer = cache.get("answer")
        if not answer:
            why = ("This page only shows when you're signed in." if len(page.text.split()) < 80
                   else "Only a public preview is visible.") + " Paste the names from it (one per line), or skip it."
            self.set_step(sid, state="ask", ask={"title": f"{host} needs you to sign in", "why": why, "url": url, "host": host},
                          thought="This page needs sign-in. Rather than guess what's on it, I'm asking you.")
            self.run.status = "waiting"
            self.run.sources[url] = {"state": "ask", "title": page.title or host}
            await self.save()
            ev = _ANSWERED.setdefault(self.run_id, asyncio.Event())
            ev.clear()
            await ev.wait()
            await self.session.refresh(self.run)
            self.run.status = "running"
            answer = (self.run.sources.get(url) or {}).get("answer")
            t0 = time.monotonic()
        if not answer or answer.get("action") == "skip":
            res = "Skipped: it needs sign-in. Paste the names in your description, or add them in step 3."
            self.run.sources[url] = {"state": "fail", "result": res, "topics": [], "title": page.title or host, "status": "Needs sign-in", "answer": answer}
            await self.end_step(sid, t0, state="fail", result=res, ask=None)
            return
        names = [ln.strip(" -•\t") for ln in answer.get("text", "").splitlines() if ln.strip(" -•\t")][:150]
        title = page.title if page.title and not re.search(r"sign|log ?in", page.title, re.I) else f"From {host}"
        topic = {"title": title[:200], "src": url, "minutes": 20 * len(names), "subs": [{"title": n[:300], "src": "", "subs": []} for n in names]}
        res = f"Used the {len(names)} item{'s' if len(names) != 1 else ''} you pasted and added them as sub-items."
        self.run.sources[url] = {"state": "ok", "result": res, "topics": [topic], "title": title, "track": "", "status": "Pasted", "answer": answer}
        await self.end_step(sid, t0, state="ok", result=res, ask=None)

    async def search(self) -> None:
        f = self.run.facts
        t0 = await self.start_step("search", "Checking what your goal needs that none of your links cover.")
        covered = "; ".join(s.get("title", "") for s in self.run.sources.values() if s.get("topics")) or "nothing yet"
        data = await self.ask("quick", [{"role": "system", "content": SEARCH_PROMPT.format(
            goal=f["goal"], covered=covered[:1500], wants=", ".join(f.get("wants") or []) or "nothing else",
            free="Only free courses. " if f.get("free_only") else "")}], max_tokens=600)
        queries = [str(q)[:150] for q in (data.get("queries") or [])][:3]
        if not queries:
            await self.end_step("search", t0, result="Your sources cover the goal. Nothing to add.", thought=str(data.get("thought") or "")[:400])
            return
        found, hosts = [], []
        for q in queries:
            results = await ai_tools.web_search(q, limit=4)
            for r in results[:2]:
                if r["url"] in self.run.sources or len(found) >= 3:
                    continue
                page = await ai_tools.fetch_page(r["url"])
                if page.status != "ok":
                    continue
                entry = await self._summarise("", r["url"], page, t0, searched=True)
                if entry["topics"]:
                    found.append(entry)
                    hosts.append(ai_tools.host_of(r["url"]))
        thought = str(data.get("thought") or "")[:400]
        if found:
            res = f"Found {len(found)} source{'s' if len(found) != 1 else ''}: " + "; ".join(e["title"] for e in found)[:240]
        else:
            res = "Searched, but found nothing that fit. The board uses your own sources."
        await self.end_step("search", t0, result=res, thought=thought, chips=sorted(set(hosts)), state="ok" if found else "warn")

    def _hours(self) -> tuple[int, list[dict], int]:
        """(available minutes, study tracks with target hours, revision hours)."""
        f = self.run.facts
        start, end = _d(f["start"], date.today()), _d(f["end"], date.today())
        custom = [{"start": _d(c["start"], start), "end": _d(c["end"], start), "minutes": c["minutes"]} for c in f["days_off"]]
        avail = available_minutes(start, end, f["weekday_minutes"], f["weekend_minutes"], custom)
        rev_h = round(avail / 60 * 0.12) if f.get("revision_wanted", True) else 0
        study_h = max(0, round(avail / 60) - rev_h)
        names = f["tracks"] or [{"name": t, "share": 0} for t in sorted({s.get("track") for s in self.run.sources.values() if s.get("track")})] \
            or [{"name": "Study", "share": 100}]
        total = sum(t["share"] for t in names) or len(names)
        tracks = []
        for i, t in enumerate(names):
            share = (t["share"] or total / len(names)) / total
            tracks.append({"name": t["name"], "color": COLORS[i % len(COLORS)], "hours": int(round(study_h * share / 5) * 5)})
        return avail, tracks, rev_h

    async def board(self) -> None:
        f = self.run.facts
        t0 = await self.start_step("board", "Splitting your time between the tracks, ordering topics so basics come first, and giving each a due date.")
        avail, tracks, rev_h = self._hours()
        src_lines = []
        for url, s in self.run.sources.items():
            if not s.get("topics"):
                continue
            tops = [{"t": t["title"], "m": t["minutes"], "src": t.get("src", ""), "subs": [x["title"] for x in t.get("subs", [])][:12]} for t in s["topics"][:20]]
            src_lines.append(json.dumps({"source": s.get("title"), "url": url, "track": s.get("track", ""),
                                         "optional": bool(s.get("paid") and f.get("free_only")), "topics": tops}, ensure_ascii=False))
        time_line = f"{fmt_m(f['weekday_minutes'])} weekdays, {fmt_m(f['weekend_minutes'])} weekends" + "".join(
            f"; {c['label']} {c['start']} to {c['end']} at {fmt_m(c['minutes'])}" for c in f["days_off"])
        prompt = BOARD_PROMPT.format(goal=f["goal"], start=f["start"], end=f["end"], time=time_line,
                                     tracks=", ".join(f"{t['name']} {t['hours']} h" for t in tracks),
                                     free="Free courses only; anything paid is optional. " if f.get("free_only") else "",
                                     sources="\n".join(src_lines)[:16000] or "No sources: build it from what you know, and say so in assumptions.",
                                     wants=("They also want: " + ", ".join(f["wants"])) if f.get("wants") else "")
        names = [t["name"] for t in tracks]
        data = await self.ask("plan", [{"role": "system", "content": prompt}], validate=lambda d: _check_board(d, names), max_tokens=6000)
        self.run.result = self._draft(data, tracks, rev_h, avail)
        r = self.run.result
        await self.end_step("board", t0, thought=str(data.get("thought") or "")[:500],
                            result=f"{len(r['draft']['tracks'])} tracks, {len(r['draft']['groups'])} groups, {r['stats']['topics']} topics, "
                                   f"{r['stats']['subs']} sub-items, each with a due date.")

    def _draft(self, data: dict, tracks: list[dict], rev_h: int, avail: int) -> dict:
        f = self.run.facts
        start, end = _d(f["start"], date.today()), _d(f["end"], date.today())
        names = [t["name"] for t in tracks]
        draft_tracks = [TrackDraft(name=t["name"], color=t["color"], target_hours=t["hours"]) for t in tracks]
        if rev_h:
            draft_tracks.append(TrackDraft(name="Revision", color=REVISION_COLOR, target_hours=rev_h))
        groups = []
        for g in data["groups"]:
            ti = _track_index(g.get("track"), names)
            items = [_item(i, 0) for i in (g.get("items") or []) if str(i.get("title") or "").strip()]
            if items:
                groups.append((GroupDraft(name=str(g.get("name") or "Topics")[:200], track_index=ti, items=[x[0] for x in items]), [x[1] for x in items]))
        custom = [CustomDayDraft(label=c["label"], start=_d(c["start"], start), end=_d(c["end"], start), minutes=c["minutes"]) for c in f["days_off"]]
        late = _due_dates(groups, draft_tracks, start, end, f["weekday_minutes"], f["weekend_minutes"], _custom(custom))
        weekdays = f.get("revision_weekdays") or [2, 6]
        draft = PlanDraft(name=f["plan_name"], start=start, end=end, weekday_minutes=f["weekday_minutes"], weekend_minutes=f["weekend_minutes"],
                          revision_weekdays=weekdays if rev_h else [], tracks=draft_tracks, custom_days=custom, groups=[g for g, _ in groups])
        assumptions = list(f.get("defaults") or [])
        if rev_h and not f.get("revision_weekdays"):
            assumptions.append("Revision on Wednesday and Sunday, since you did not pick days.")
        assumptions += [str(a)[:300] for a in (data.get("assumptions") or [])][:8]
        if any(s.get("video") for s in self.run.sources.values()):
            p = str(self.run.input.get("pace") or "2")
            assumptions.append(f"Videos take {float(p):g}× their length ({PACE_WORDS.get(p, '')}), split by chapter.")
        attention = []
        for url, s in self.run.sources.items():
            if s.get("state") == "fail":
                attention.append({"text": f"{ai_tools.host_of(url)}: {s.get('result', '')}", "action": "Add in step 3", "do": "step3", "level": "fail"})
            elif s.get("paid") and f.get("free_only"):
                attention.append({"text": f"{s.get('title') or ai_tools.host_of(url)} is paid. Kept as optional because you said free only.",
                                  "action": "Remove it", "do": "remove", "url": url, "level": "warn"})
            elif s.get("partial"):
                attention.append({"text": f"{s.get('title') or ai_tools.host_of(url)} was only partly readable. Check its topics.",
                                  "action": "Check in step 3", "do": "step3", "level": "warn"})
        if late:
            attention.append({"text": f"{late} topic{'s' if late != 1 else ''} don't fit before the end date, so they're due on the last day.",
                              "action": "Change dates", "do": "step1", "level": "warn"})
        return {"draft": json.loads(draft.model_dump_json()), "assumptions": assumptions, "attention": attention,
                "stats": _stats(draft, avail), "thought": str(data.get("thought") or "")[:500]}

    async def revision(self) -> None:
        t0 = await self.start_step("rev", "Booking revision days and working out how often each topic comes back.")
        draft = PlanDraft.model_validate(self.run.result["draft"])
        if not draft.revision_weekdays:
            await self.end_step("rev", t0, result="You didn't want revision, so none is booked.")
            return
        sched = plans.preview(draft).schedule
        names = " and ".join(ISO_NAMES[d] for d in draft.revision_weekdays)
        self.run.result["stats"] |= {"revision_days": sched.revision_days, "revision_minutes": sched.total_minutes}
        res = (f"{names}: {sched.revision_days} revision days, about {fmt_m(sched.total_minutes)}, "
               f"every topic revised up to {max(1, round(sched.per_topic))} times.")
        await self.end_step("rev", t0, result=res, state="warn" if sched.warning else "ok", thought=sched.warning or "")

    async def fit(self) -> None:
        t0 = await self.start_step("fit", "Adding up the track targets and comparing them with the hours you have.")
        s = self.run.result["stats"]
        gap = s["available_hours"] - s["target_hours"]
        if gap >= 0:
            res = f"{s['target_hours']} h of targets, about {s['available_hours']} h available. Fits with {gap} h to spare."
            await self.end_step("fit", t0, result=res)
        else:
            res = f"{s['target_hours']} h of targets but only about {s['available_hours']} h available: {-gap} h over."
            self.run.result["attention"].append({"text": res + " Lower a target or add time.", "action": "Fix in step 2", "do": "step2", "level": "warn"})
            await self.end_step("fit", t0, result=res, state="warn")

    async def do_refine(self) -> None:
        f = self.run.facts
        sid = f"redo{uuid.uuid4().hex[:6]}"
        self.run.trace.append({"id": sid, "kind": "board", "title": f"Redo: {self.refine[:80]}", "state": "waiting"})
        self.run.trace += [{"id": "rev", "kind": "rev", "title": "Work out revision", "state": "waiting"},
                           {"id": "fit", "kind": "fit", "title": "Check it fits", "state": "waiting"}]
        # Older rev/fit rows keep their results; the new ones replace them in `step()` lookups.
        self.run.trace = _dedupe_last(self.run.trace, ("rev", "fit"))
        t0 = await self.start_step(sid, "Changing only what you asked for; the sources aren't read again.")
        cur = self.run.result["draft"]
        names = [t["name"] for t in cur["tracks"] if t["name"] != "Revision"]
        board = [{"name": g["name"], "track": (cur["tracks"][g["track_index"]]["name"] if g.get("track_index") is not None else ""),
                  "items": [_compact(i) for i in g["items"]]} for g in cur["groups"]]
        prompt = REFINE_PROMPT.format(ask=self.refine[:500], start=cur["start"], end=cur["end"],
                                      time=f"{fmt_m(cur['weekday_minutes'])} weekdays, {fmt_m(cur['weekend_minutes'])} weekends",
                                      tracks=", ".join(f"{t['name']} {t['target_hours']} h" for t in cur["tracks"]),
                                      board=json.dumps(board, ensure_ascii=False)[:16000])
        data = await self.ask("plan", [{"role": "system", "content": prompt}], validate=lambda d: _check_board(d, names), max_tokens=6000)
        if data.get("weekday_minutes"):
            f["weekday_minutes"] = _int(data["weekday_minutes"], f["weekday_minutes"])
        if data.get("weekend_minutes"):
            f["weekend_minutes"] = _int(data["weekend_minutes"], f["weekend_minutes"])
        self.run.facts = dict(f)
        avail, tracks, rev_h = self._hours()
        old = {t["name"]: t for t in cur["tracks"]}
        for t in tracks:
            if t["name"] in old:
                t["color"] = old[t["name"]]["color"]
        prev = self.run.result
        self.run.result = self._draft(data, tracks, rev_h, avail)
        self.run.result["assumptions"] = list(dict.fromkeys(prev.get("assumptions", []) + self.run.result["assumptions"]))
        await self.end_step(sid, t0, thought=str(data.get("thought") or "")[:500], result=str(data.get("result") or "Done.")[:300])

    # ----- driver -----
    async def __call__(self) -> None:
        self._counted = 0
        async with SessionLocal() as session:
            self.session = session
            self.run = await session.get(AiRun, self.run_id)
            if self.run is None:
                return
            user = await session.get(User, self.run.user_id)
            self.router = await Router(session, user, self.on_event).setup()
            self.run.status, self.run.failure, self.run.resume_at = "running", {}, None
            try:
                if self.refine:
                    await self.do_refine()
                else:
                    self.run.trace = self.plan_steps()
                    await self.save()
                    await self.facts()
                    if self.run.input.get("open_links", True):
                        for i, url in enumerate(self.links()):
                            await self.read_source(f"src{i}", url)
                    if self.run.input.get("web_search", True):
                        await self.search()
                    await self.board()
                await self.revision()
                await self.fit()
                self.run.result["elapsed"] = round((_now() - _aware(self.run.created_at)).total_seconds())
                self.run.result["sources"] = _source_rows(self.run.sources)
                self.run.status = "review"
                await self.save()
            except asyncio.CancelledError:
                self._stop_running("Stopped.")
                self.run.status = "stopped"
                await self.save()
                raise
            except AllFailed as e:
                await self._failed(e)
            except Exception as e:  # noqa: BLE001 — a run must end in a state the drawer can show
                log.exception("AI run %s failed", self.run_id)
                self._stop_running(f"Something went wrong: {e}")
                self.run.status = "error"
                self.run.failure = {"kind": "error", "message": f"Something went wrong while {self._stage()}: {str(e)[:300]}"}
                await self.save()

    def _stage(self) -> str:
        cur = next((t for t in self.run.trace if t["state"] == "running"), None)
        return (cur["title"][0].lower() + cur["title"][1:]) if cur else "planning"

    def _stop_running(self, note: str) -> None:
        for t in self.run.trace:
            if t["state"] in ("running", "ask"):
                t["state"], t["result"] = "fail", note

    async def _failed(self, e: AllFailed) -> None:
        stage = self._stage()
        self._stop_running("Every model in the routing failed here.")
        exhausted, resets = [], []
        for a in e.attempts:
            cfg = self.router.configs.get(a["config_id"])
            if cfg is None:
                continue
            st = await self.session.get(LlmStatus, cfg.id)
            t = llm_client.target(cfg, st)
            limit, per = llm_client.limit_of(t)
            used = st.used if st else 0
            until = llm_client.blocked_until(st) or llm_client.next_reset(cfg.provider)
            spent = a["outcome"] == "daily" or (a["outcome"] == "skipped" and used >= limit)
            if limit and spent:
                why = f"{used:,} of {limit:,} requests used {per}"
            elif a["outcome"] == "skipped":
                why = "Paused after hitting its per-minute limit"
            else:
                why = a.get("message", "")[:160]
            exhausted.append({"name": t.display, "color": t.color, "why": why, "reset": until.isoformat(), "outcome": a["outcome"]})
            resets.append(until)
        kept = sum(1 for s in self.run.sources.values() if s.get("topics"))
        self.run.failure = {"kind": "limits" if e.out_of_requests else "error", "job": e.job, "stage": stage, "exhausted": exhausted,
                            "kept": kept, "reset": min(resets).isoformat() if resets else None,
                            "message": "" if e.out_of_requests else (e.last.message if e.last else "No model is set up for this job.")}
        if e.final == "retry" and resets:
            self.run.status, self.run.resume_at = "scheduled", min(resets)
        else:
            self.run.status = "error"
        await self.save()


# ---------- board shaping ----------
def _check_board(d: dict, names: list[str]) -> dict:
    groups = d.get("groups")
    if not isinstance(groups, list) or not any(isinstance(g, dict) and g.get("items") for g in groups):
        raise LlmError("bad", "The board had no groups or items")
    return d


def _track_index(name, names: list[str]) -> int | None:
    n = str(name or "").strip().lower()
    for i, x in enumerate(names):
        if x.lower() == n:
            return i
    for i, x in enumerate(names):
        if n and (n in x.lower() or x.lower() in n):
            return i
    return 0 if names else None


def _src(v) -> str:
    v = str(v or "").strip()
    return v[:1000] if v.startswith(("https://", "http://")) else ""


def _item(i: dict, level: int) -> tuple[ItemDraft, int]:
    subs = [_item(s, level + 1)[0] for s in (i.get("subs") or [])[:40] if isinstance(s, dict) and str(s.get("title") or "").strip()] if level < 3 else []
    minutes = _int(i.get("minutes"), 0, 0, 100000) or 20 + 10 * len(subs)
    return ItemDraft(title=str(i.get("title")).strip()[:500], src=_src(i.get("src")), ai=True, subs=subs), minutes


def _clean_topics(topics, url: str) -> list[dict]:
    out = []
    for t in (topics or [])[:20]:
        if not isinstance(t, dict) or not str(t.get("title") or "").strip():
            continue
        subs = [{"title": str(s.get("title"))[:300], "src": _src(s.get("src")), "subs": []}
                for s in (t.get("subs") or [])[:12] if isinstance(s, dict) and str(s.get("title") or "").strip()]
        out.append({"title": str(t["title"])[:300], "src": _src(t.get("src")) or url, "minutes": _int(t.get("minutes"), 60, 5, 6000), "subs": subs})
    return out


def _compact(i: dict) -> dict:
    return {"title": i["title"], "src": i.get("src", ""), "subs": [_compact(s) for s in i.get("subs", [])]}


def _due_dates(groups: list[tuple[GroupDraft, list[int]]], tracks: list[TrackDraft], start: date, end: date,
               weekday: int, weekend: int, custom: list[dict]) -> int:
    """Give every topic a due date from the plan's own time: each track gets its share of each day, and a topic is
    due on the day its track has spent enough time to reach it. Returns how many topics only fit on the last day."""
    study = [t for t in tracks if t.name != "Revision"]
    total = sum(t.target_hours for t in study) or 1
    share = {i: tracks[i].target_hours / total for i in range(len(tracks)) if tracks[i].name != "Revision"}
    days, d = [], start
    while d <= end:
        days.append((d, day_minutes(d, weekday, weekend, custom)))
        d += timedelta(days=1)
    queues: dict[int | None, list[tuple[ItemDraft, int]]] = {}
    for g, minutes in groups:
        queues.setdefault(g.track_index, []).extend(zip(g.items, minutes, strict=True))
    late = 0
    for ti, items in queues.items():
        frac = share.get(ti, 1 / max(1, len(study)))
        # Scale topic minutes so the track's topics fill its target, not more.
        want = sum(m for _, m in items) or 1
        target = (tracks[ti].target_hours * 60) if ti is not None and ti < len(tracks) else want
        scale = min(1.0, target / want) if target else 1.0
        acc, need, di = 0.0, 0.0, 0
        for item, m in items:
            need += m * scale
            while di < len(days) and acc + days[di][1] * frac < need - 0.01:
                acc += days[di][1] * frac
                di += 1
            if di >= len(days):
                item.due, late = end, late + 1
            else:
                item.due = days[di][0]
    return late


def _stats(draft: PlanDraft, avail: int) -> dict:
    def subs(items) -> int:
        return sum(len(i.subs) + subs(i.subs) for i in items)

    return {"days": (draft.end - draft.start).days + 1, "topics": sum(len(g.items) for g in draft.groups),
            "subs": sum(subs(g.items) for g in draft.groups), "available_hours": round(avail / 60),
            "target_hours": sum(t.target_hours for t in draft.tracks), "revision_days": 0, "revision_minutes": 0}


def _source_rows(sources: dict) -> list[dict]:
    rows = []
    for url, s in sources.items():
        if s.get("state") == "ask":
            continue
        n_t = len(s.get("topics") or [])
        n_s = sum(len(t.get("subs") or []) for t in s.get("topics") or [])
        used = "Nothing" if not n_t else f"{n_t} topic{'s' if n_t != 1 else ''}" + (f", {n_s} sub-items" if n_s else "")
        if s.get("paid"):
            used += ", optional (paid)"
        rows.append({"url": url, "host": ai_tools.host_of(url), "used": used, "status": s.get("status") or "Read",
                     "level": {"fail": "fail", "warn": "warn"}.get(s.get("state"), "searched" if s.get("status") == "Searched" else "ok")})
    return rows


def _dedupe_last(trace: list[dict], ids: tuple[str, ...]) -> list[dict]:
    """Keep only the last row for each id in `ids`, renaming earlier ones so lookups find the new row."""
    seen: dict[str, int] = {}
    for i, t in enumerate(trace):
        if t["id"] in ids:
            seen[t["id"]] = i
    out = []
    for i, t in enumerate(trace):
        if t["id"] in ids and seen[t["id"]] != i:
            t = t | {"id": f"{t['id']}-{i}"}
        out.append(t)
    return out


def _aware(d: datetime) -> datetime:
    return d.replace(tzinfo=UTC) if d.tzinfo is None else d


def remove_source(run: AiRun, url: str) -> None:
    """Take a source's topics out of the draft (for "Remove it" on a paid course)."""
    draft = run.result["draft"]
    host = ai_tools.host_of(url)

    def keep(i: dict) -> bool:
        return not (i.get("src") and (i["src"] == url or ai_tools.host_of(i["src"]) == host))

    for g in draft["groups"]:
        g["items"] = [i for i in g["items"] if keep(i)]
    draft["groups"] = [g for g in draft["groups"] if g["items"]]
    run.result["attention"] = [a for a in run.result.get("attention", []) if a.get("url") != url]
    d = PlanDraft.model_validate(draft)
    run.result["stats"] |= {"topics": sum(len(g.items) for g in d.groups),
                            "subs": _stats(d, run.result["stats"]["available_hours"] * 60)["subs"]}
    flag_modified(run, "result")


# ---------- starting, answering, stopping ----------
def is_live(run_id: uuid.UUID) -> bool:
    t = _TASKS.get(run_id)
    return t is not None and not t.done()


def launch(run_id: uuid.UUID, refine: str = "") -> None:
    if is_live(run_id):
        return
    task = asyncio.create_task(Pipeline(run_id, refine)())
    _TASKS[run_id] = task
    task.add_done_callback(lambda _: _TASKS.pop(run_id, None) if _TASKS.get(run_id) is task else None)


def answered(run_id: uuid.UUID) -> bool:
    """Wake a run waiting on the user. False if its task is gone (after a restart), so the caller relaunches it."""
    ev = _ANSWERED.get(run_id)
    if ev is not None and is_live(run_id):
        ev.set()
        return True
    return False


async def stop(run_id: uuid.UUID) -> None:
    t = _TASKS.get(run_id)
    if t and not t.done():
        t.cancel()
        try:
            await t
        except (asyncio.CancelledError, Exception):  # noqa: BLE001
            pass


async def recover() -> None:
    """After a restart: resume recent runs that were mid-way, and fail old ones."""
    async with SessionLocal() as session:
        runs = list(await session.scalars(select(AiRun).where(AiRun.status == "running")))
        cutoff = _now() - timedelta(hours=1)
        resume = []
        for r in runs:
            if _aware(r.updated_at) >= cutoff:
                resume.append(r.id)
            else:
                r.status = "error"
                r.failure = {"kind": "error", "message": "The server restarted during this run. What it read is kept: Retry to finish."}
        await session.commit()
    for rid in resume:
        launch(rid)


TICK = 60  # seconds between scheduler checks


async def scheduler(stop_event: asyncio.Event) -> None:
    """Every minute, resume runs whose "finish when the limit resets" time has come. The first check waits a minute,
    so start-up (migrations, `recover`) has the database to itself."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=TICK)
            return
        except TimeoutError:
            pass
        try:
            async with SessionLocal() as session:
                due = list(await session.scalars(select(AiRun.id).where(AiRun.status == "scheduled", AiRun.resume_at <= _now())))
            for rid in due:
                launch(rid)
        except Exception:  # noqa: BLE001
            log.exception("AI scheduler tick failed")
