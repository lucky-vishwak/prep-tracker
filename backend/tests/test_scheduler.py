from datetime import date

from app.services.plans import preview, template_draft
from app.services.revision import Topic, build, topic_minutes


def test_template_schedule_matches_design():
    """Wed + Sun over the GenAI template: the numbers shown in the design."""
    draft = template_draft("genai-interview-prep", None)
    draft.groups = draft.groups[:3]  # the design's preview used the first three groups
    s = preview(draft).schedule
    assert (s.revision_days, s.topics, s.per_topic) == (15, 22, 5.0)
    assert round(s.total_minutes / 60, 1) == 20.5
    assert s.warning == ""
    assert all(d.minutes <= d.budget + 5 for d in s.days)
    assert s.days[-1].final and any(e.kind == "sweep" for e in s.days[-1].entries)


def test_big_topic_on_short_days_warns():
    draft = template_draft("genai-interview-prep", None)
    draft.groups = draft.groups[:3]
    draft.revision_weekdays = [0, 2, 4, 6]
    assert "Binary search is bigger than one session" in preview(draft).schedule.warning


def test_passes_shrink_and_follow_gaps():
    class P:
        start, end, weekday_minutes, weekend_minutes, custom_days = date(2027, 1, 4), date(2027, 3, 1), 600, 600, []

    t = Topic("t", "Heaps", date(2027, 1, 4), topic_minutes(True, 5))
    res = build(P, list(range(7)), [t], revision_hours=None)
    minutes = [e.minutes for d in res.schedule.days for e in d.entries]
    assert minutes[:5] == [60, 36, 24, 15, 9]
    gaps = [(b - a).days for a, b in zip(list(res.by_day), list(res.by_day)[1:], strict=False)]
    assert gaps[:4] == [2, 4, 7, 16]


def test_no_revision_days():
    draft = template_draft("genai-interview-prep", None)
    draft.revision_weekdays = []
    s = preview(draft).schedule
    assert s.days == [] and s.revision_days == 0
