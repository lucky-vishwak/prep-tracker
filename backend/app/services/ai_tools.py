"""What the Create with AI agent can open: web pages, YouTube videos and playlists, PDFs, and a free web search.

Everything is plain HTTP with size and time caps. Nothing here signs in anywhere: a page that needs sign-in is
reported as such, and the run asks the user to paste what it can't read.
"""
from __future__ import annotations

import io
import json
import re
from dataclasses import dataclass, field
from html import unescape
from html.parser import HTMLParser
from urllib.parse import parse_qs, quote_plus, unquote, urlparse

import httpx

# Tests swap this for an httpx.MockTransport.
TRANSPORT: httpx.AsyncBaseTransport | None = None
MAX_BYTES = 3_000_000
MAX_TEXT = 60_000
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36")

# (pattern, kind, what the agent can read, ok | warn) — the frontend shows the same list as you type.
KINDS = [
    (r"youtube\.com/playlist|[?&]list=", "Playlist", "Reads each video's length, chapters and captions", "ok"),
    (r"youtube\.com/watch|youtu\.be/|youtube\.com/shorts/", "Video", "Reads its length, chapters and captions", "ok"),
    (r"udemy\.com|coursera\.org|educative\.io|pluralsight\.com|linkedin\.com/learning", "Paid course", "Asks you to paste it if the page needs sign-in", "warn"),
    (r"leetcode\.com|neetcode\.io/practice|hackerrank\.com", "Problem list", "May need sign-in. It will ask you during the run.", "warn"),
    (r"\.pdf($|\?)", "PDF", "Reads the text", "ok"),
    (r"takeuforward|striver", "Course sheet", "Public page", "ok"),
    (r"github\.com", "Repository", "Reads the README", "ok"),
]


def kind_of(url: str) -> tuple[str, str, str]:
    for pat, kind, note, level in KINDS:
        if re.search(pat, url, re.I):
            return kind, note, level
    return "Web page", "Public page", "ok"


def links_in(text: str, limit: int = 12) -> list[str]:
    seen: list[str] = []
    for u in re.findall(r"https?://[^\s<>()\"']+", text):
        u = u.rstrip(".,;:!?]")
        if u not in seen:
            seen.append(u)
    return seen[:limit]


def host_of(url: str) -> str:
    return (urlparse(url).hostname or url).removeprefix("www.")


@dataclass
class Page:
    url: str
    kind: str = "page"  # page | video | playlist | pdf
    title: str = ""
    outline: list[str] = field(default_factory=list)
    text: str = ""
    status: str = "ok"  # ok | sign_in | failed
    note: str = ""
    minutes: int = 0  # videos and playlists: total length
    chapters: list[dict] = field(default_factory=list)  # {at, title, minutes}
    videos: list[dict] = field(default_factory=list)  # playlists: {title, url, minutes}
    captions: bool = False

    def as_dict(self) -> dict:
        return self.__dict__ | {"text": self.text[:MAX_TEXT]}


def http(timeout: float = 20) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=timeout, transport=TRANSPORT, follow_redirects=True,
                             headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})


async def _get(url: str, timeout: float = 20) -> httpx.Response:
    async with http(timeout) as c:
        async with c.stream("GET", url) as r:
            chunks, size = [], 0
            async for chunk in r.aiter_bytes():
                chunks.append(chunk)
                size += len(chunk)
                if size > MAX_BYTES:
                    break
            r._content = b"".join(chunks)  # noqa: SLF001 — keep the capped body
            return r


# ---------- web pages ----------
class _Reader(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form", "button", "iframe"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title, self.outline, self.parts = "", [], []
        self._skip, self._in_title, self._heading, self._buf = 0, False, None, []

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        elif tag == "title":
            self._in_title = True
        elif tag in ("h1", "h2", "h3", "h4") and not self._skip:
            self._heading, self._buf = tag, []
        elif tag in ("p", "li", "br", "div", "tr", "section", "article") and not self._skip:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1
        elif tag == "title":
            self._in_title = False
        elif tag == self._heading:
            h = " ".join("".join(self._buf).split())
            if h and len(self.outline) < 80:
                self.outline.append(h[:160])
            self._heading = None
            self.parts.append("\n")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        if self._skip:
            return
        if self._heading:
            self._buf.append(data)
        self.parts.append(data)


_SIGN_IN = re.compile(r"\b(sign in|log in|login|sign up to (?:view|continue)|please log in|you must be logged in|subscribe to unlock|premium)\b", re.I)


def read_html(url: str, html: str) -> Page:
    r = _Reader()
    try:
        r.feed(html)
    except Exception:  # noqa: BLE001 — a broken page still gives whatever was parsed
        pass
    text = re.sub(r"\n\s*\n+", "\n", re.sub(r"[ \t\r\f\v]+", " ", "".join(r.parts))).strip()
    title = " ".join(unescape(r.title).split())
    return Page(url=url, title=title[:200], outline=r.outline, text=text[:MAX_TEXT])


def looks_signed_out(final_url: str, page: Page) -> bool:
    path = urlparse(final_url).path.lower()
    if re.search(r"/(login|signin|sign-in|accounts/login|auth)\b", path):
        return True
    words = len(page.text.split())
    return words < 250 and bool(_SIGN_IN.search(page.text[:3000] + " " + page.title))


async def fetch_page(url: str) -> Page:
    try:
        r = await _get(url)
    except httpx.HTTPError as exc:
        return Page(url=url, status="failed", note=f"Couldn't open it: {type(exc).__name__}")
    ctype = r.headers.get("content-type", "")
    if r.status_code in (401, 403) or (r.status_code == 404 and "leetcode" in url):
        return Page(url=url, status="sign_in", note=f"The page answered {r.status_code}: it needs sign-in or blocks robots.")
    if r.status_code >= 400:
        return Page(url=url, status="failed", note=f"The page answered {r.status_code}.")
    if "pdf" in ctype or url.lower().split("?")[0].endswith(".pdf"):
        return read_pdf(url, r.content)
    page = read_html(str(r.url), r.text)
    page.url = url
    if looks_signed_out(str(r.url), page):
        page.status, page.note = "sign_in", "Only a sign-in page or a short public preview is visible."
    return page


def read_pdf(url: str, data: bytes) -> Page:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        text = "\n".join((p.extract_text() or "") for p in reader.pages[:60])
        title = (reader.metadata.title if reader.metadata else "") or url.rsplit("/", 1)[-1]
    except Exception as exc:  # noqa: BLE001
        return Page(url=url, kind="pdf", status="failed", note=f"Couldn't read the PDF: {type(exc).__name__}")
    outline = [ln.strip() for ln in text.splitlines() if re.match(r"^(\d+(\.\d+)*|Chapter|Unit|Module|Week)\b", ln.strip())][:60]
    return Page(url=url, kind="pdf", title=str(title)[:200], outline=outline, text=text[:MAX_TEXT])


# ---------- YouTube ----------
def _json_after(html: str, marker: str) -> dict | None:
    i = html.find(marker)
    if i < 0:
        return None
    i = html.find("{", i)
    depth, in_str, esc = 0, False, False
    for j in range(i, min(len(html), i + 5_000_000)):
        ch = html[j]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(html[i:j + 1])
                except ValueError:
                    return None
    return None


def _walk(o, key: str):
    if isinstance(o, dict):
        for k, v in o.items():
            if k == key:
                yield v
            yield from _walk(v, key)
    elif isinstance(o, list):
        for v in o:
            yield from _walk(v, key)


def _text(o) -> str:
    if isinstance(o, dict):
        if "simpleText" in o:
            return o["simpleText"]
        return "".join(r.get("text", "") for r in o.get("runs", []))
    return str(o or "")


def _secs(stamp: str) -> int:
    n = 0
    for p in stamp.split(":"):
        n = n * 60 + int(p)
    return n


def chapters_from_description(desc: str, total: int) -> list[dict]:
    rows = []
    for m in re.finditer(r"^\s*\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.+?)\s*$", desc, re.M):
        rows.append((_secs(m.group(1)), m.group(2)[:120]))
    if len(rows) < 2 or rows[0][0] != 0:
        return []
    return _chapter_rows(rows, total)


def _chapter_rows(rows: list[tuple[int, str]], total: int) -> list[dict]:
    out = []
    for i, (at, title) in enumerate(rows):
        end = rows[i + 1][0] if i + 1 < len(rows) else total
        out.append({"at": f"{at // 3600}:{at % 3600 // 60:02d}:{at % 60:02d}" if at >= 3600 else f"{at // 60}:{at % 60:02d}",
                    "title": title, "minutes": max(1, round((end - at) / 60))})
    return out


async def youtube_video(url: str) -> Page:
    try:
        r = await _get(url)
    except httpx.HTTPError as exc:
        return Page(url=url, kind="video", status="failed", note=f"Couldn't open it: {type(exc).__name__}")
    html = r.text
    player = _json_after(html, "ytInitialPlayerResponse") or {}
    details = player.get("videoDetails") or {}
    if not details:
        return await _oembed(url, "YouTube didn't share the video's details (it may be blocking automated requests).")
    total = int(details.get("lengthSeconds") or 0)
    page = Page(url=url, kind="video", title=details.get("title", "")[:200], minutes=round(total / 60))
    data = _json_after(html, "ytInitialData") or {}
    rows = []
    for marker in _walk(data, "chapterRenderer"):
        try:
            rows.append((int(marker["timeRangeStartMillis"]) // 1000, _text(marker["title"])[:120]))
        except (KeyError, TypeError, ValueError):
            continue
    page.chapters = _chapter_rows(sorted(set(rows)), total) if len(rows) >= 2 else chapters_from_description(details.get("shortDescription", ""), total)
    tracks = (((player.get("captions") or {}).get("playerCaptionsTracklistRenderer") or {}).get("captionTracks") or [])
    track = next((t for t in tracks if str(t.get("languageCode", "")).startswith("en")), tracks[0] if tracks else None)
    if track and track.get("baseUrl"):
        try:
            cr = await _get(track["baseUrl"] + "&fmt=json3", timeout=15)
            events = cr.json().get("events", [])
            page.text = " ".join("".join(s.get("utf8", "") for s in e.get("segs", [])) for e in events if e.get("segs"))[:MAX_TEXT]
            page.captions = bool(page.text.strip())
        except (httpx.HTTPError, ValueError):
            page.captions = False
    if not page.captions:
        page.text = details.get("shortDescription", "")[:MAX_TEXT]
        page.note = "No captions could be read: planned from the title and chapters."
    page.outline = [c["title"] for c in page.chapters][:40]
    return page


async def _oembed(url: str, note: str) -> Page:
    try:
        r = await _get(f"https://www.youtube.com/oembed?format=json&url={quote_plus(url)}", timeout=10)
        title = r.json().get("title", "") if r.status_code == 200 else ""
    except (httpx.HTTPError, ValueError):
        title = ""
    return Page(url=url, kind="video", title=title, status="ok" if title else "failed", note=note)


async def youtube_playlist(url: str) -> Page:
    try:
        r = await _get(url)
    except httpx.HTTPError as exc:
        return Page(url=url, kind="playlist", status="failed", note=f"Couldn't open it: {type(exc).__name__}")
    data = _json_after(r.text, "ytInitialData") or {}
    videos = []
    for v in _walk(data, "playlistVideoRenderer"):
        secs = int(v.get("lengthSeconds") or 0)
        videos.append({"title": _text(v.get("title"))[:160], "url": f"https://www.youtube.com/watch?v={v.get('videoId', '')}",
                       "minutes": max(1, round(secs / 60)) if secs else 0})
    for v in _walk(data, "lockupViewModel"):  # newer playlist layout
        vid = v.get("contentId")
        title = next(iter(_walk(v, "title")), {})
        if vid and not any(vid in x["url"] for x in videos):
            videos.append({"title": (title.get("content") if isinstance(title, dict) else str(title))[:160],
                           "url": f"https://www.youtube.com/watch?v={vid}", "minutes": 0})
    title = next((_text(t) for t in _walk(data, "title") if isinstance(t, dict) and ("simpleText" in t or "runs" in t)), "")
    meta = re.search(r'<meta name="title" content="([^"]+)"', r.text)
    page = Page(url=url, kind="playlist", title=(unescape(meta.group(1)) if meta else title)[:200], videos=videos[:200],
                minutes=sum(v["minutes"] for v in videos))
    page.outline = [v["title"] for v in videos][:60]
    if not videos:
        page.status, page.note = "failed", "YouTube didn't list the playlist's videos (it may be blocking automated requests)."
    return page


async def open_source(url: str) -> Page:
    kind = kind_of(url)[0]
    if kind == "Playlist" and "youtube" in url:
        return await youtube_playlist(url)
    if kind == "Video":
        return await youtube_video(url)
    return await fetch_page(url)


# ---------- web search ----------
class _Results(HTMLParser):
    """Result links from DuckDuckGo's or Bing's plain-HTML results page."""

    def __init__(self, engine: str):
        super().__init__(convert_charrefs=True)
        self.engine, self.rows, self._a, self._snip, self._buf, self._in_h2 = engine, [], None, False, [], False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class") or ""
        if tag == "a" and (("result__a" in cls) if self.engine == "ddg" else self._in_h2):
            self._a, self._buf = a.get("href", ""), []
        elif tag == "h2" and self.engine == "bing":
            self._in_h2 = True
        elif ("result__snippet" in cls) or (self.engine == "bing" and tag == "p" and self.rows and not self.rows[-1]["snippet"]):
            self._snip, self._buf = True, []

    def handle_endtag(self, tag):
        if tag == "a" and self._a is not None:
            self.rows.append({"url": self._a, "title": " ".join("".join(self._buf).split()), "snippet": ""})
            self._a = None
        elif tag == "h2":
            self._in_h2 = False
        elif self._snip and tag in ("a", "p", "div", "td"):
            if self.rows:
                self.rows[-1]["snippet"] = " ".join("".join(self._buf).split())[:300]
            self._snip = False

    def handle_data(self, data):
        if self._a is not None or self._snip:
            self._buf.append(data)


def _real_url(href: str) -> str:
    if href.startswith("//"):
        href = "https:" + href
    q = parse_qs(urlparse(href).query)
    if "uddg" in q:
        return unquote(q["uddg"][0])
    return href


async def web_search(query: str, limit: int = 5) -> list[dict]:
    """Free web search: DuckDuckGo's HTML results, then Bing's if DuckDuckGo gives nothing."""
    for engine, url in (("ddg", f"https://html.duckduckgo.com/html/?q={quote_plus(query)}"),
                        ("bing", f"https://www.bing.com/search?q={quote_plus(query)}&setlang=en")):
        try:
            r = await _get(url, timeout=15)
        except httpx.HTTPError:
            continue
        if r.status_code >= 400:
            continue
        p = _Results(engine)
        try:
            p.feed(r.text)
        except Exception:  # noqa: BLE001
            continue
        rows, seen = [], set()
        for row in p.rows:
            u = _real_url(row["url"])
            if not u.startswith("http") or "duckduckgo.com" in u or "bing.com" in u or u in seen:
                continue
            seen.add(u)
            rows.append({"url": u, "title": row["title"][:200], "snippet": row["snippet"]})
        if rows:
            return rows[:limit]
    return []
