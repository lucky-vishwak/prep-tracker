import { PlanDraft } from '../../../core/models';
import { availableMinutes, countItems, fromDraft, newItem, planDays, stepError, toDraft } from './model';

const draft = (): PlanDraft => ({
  name: 'Prep', start: '2026-12-14', end: '2026-12-20', weekday_minutes: 120, weekend_minutes: 300, revision_weekdays: [6, 2],
  tracks: [{ id: 't1', name: 'DSA', color: '#000', target_hours: 10 }, { id: null, name: 'Revision', color: '#111', target_hours: 2 }],
  custom_days: [{ label: 'Leave', start: '2026-12-16', end: '2026-12-16', minutes: 480 }],
  groups: [{
    id: 'g1', name: 'Arrays', track_index: 0, items: [
      { id: 'i1', title: 'Two sum', src: 'https://x.org', due: '2026-12-15', ai: true, subs: [{ id: null, title: 'Variant', src: '', due: null, subs: [] }] },
    ],
  }],
});

describe('wizard model', () => {
  it('round-trips a draft, keeping ids and the AI tag', () => {
    const out = toDraft(fromDraft(draft()));
    expect(out.groups[0].track_index).toBe(0);
    expect(out.groups[0].items[0]).toEqual(jasmine.objectContaining({ id: 'i1', ai: true, due: '2026-12-15' }));
    expect(out.groups[0].items[0].subs[0].ai).toBeFalse();
    expect(out.revision_weekdays).toEqual([2, 6]);
  });

  it('leaves unticked groups, items and sub-items out', () => {
    const p = fromDraft(draft());
    p.groups[0].items[0].subs[0].on = false;
    expect(toDraft(p).groups[0].items[0].subs).toEqual([]);
    expect(countItems(p.groups[0].items)).toEqual({ items: 1, subs: 0 });
    p.groups[0].on = false;
    expect(toDraft(p).groups).toEqual([]);
  });

  it('counts the time available, custom days first', () => {
    const p = fromDraft(draft());
    // Mon 14 to Sun 20 Dec: four weekdays at 120, Wed at 480 (leave), two weekend days at 300.
    expect(planDays(p)).toBe(7);
    expect(availableMinutes(p)).toBe(4 * 120 + 480 + 2 * 300);
    p.end = '2026-12-01';
    expect(planDays(p)).toBe(0);
  });

  it('explains what blocks each step', () => {
    const p = fromDraft(draft());
    expect(stepError(p, 0)).toBe('');
    p.name = ' ';
    expect(stepError(p, 0)).toBe('Give the plan a name.');
    p.name = 'Prep';
    p.tracks[1].name = '';
    expect(stepError(p, 1)).toBe('Every track needs a name.');
    p.groups[0].items.push({ ...newItem('Bad link'), src: 'ftp://x' });
    expect(stepError(p, 2)).toBe('The link for "Bad link" must start with https://');
  });
});
