import { addDays, daysBetween, parse, ymd } from '../../../core/dates';
import { CustomDayDraft, ItemDraft, PlanDraft } from '../../../core/models';

/** Board items deeper than this cannot get their own sub-items (item → 3 levels of sub-items). */
export const MAX_DEPTH = 3;
export const COLORS = ['#2b59ff', '#e0620b', '#0f8a68', '#8e3ccb', '#c41a10', '#0e7c9b', '#b8860b'];

let seq = 0;
const key = () => ++seq;

/** Wizard-side copy of the draft: every row has a stable key and an on/off checkbox. */
export interface WItem {
  key: number; id: string | null; on: boolean; open: boolean; title: string; src: string; due: string; subs: WItem[];
  /** Made by Create with AI and not edited since. */
  ai?: boolean;
  /** Editor-only state: source row open, add-sub-item row open, and its draft title. */
  srcOpen?: boolean; addOpen?: boolean; draft?: string;
}
export interface WGroup { key: number; id: string | null; on: boolean; open: boolean; name: string; track: number | null; items: WItem[]; draft?: string; }
export interface WTrack { key: number; id: string | null; name: string; color: string; target_hours: number; }
export interface WCustom extends CustomDayDraft { key: number; }
export interface WPlan {
  name: string; start: string; end: string; weekday_minutes: number; weekend_minutes: number;
  revision_weekdays: number[]; tracks: WTrack[]; custom_days: WCustom[]; groups: WGroup[];
}

const toItem = (i: ItemDraft): WItem => ({
  key: key(), id: i.id ?? null, on: true, open: false, title: i.title, src: i.src ?? '', due: i.due ?? '', ai: !!i.ai, subs: i.subs.map(toItem),
});

export function fromDraft(d: PlanDraft): WPlan {
  const tracks = d.tracks.map(t => ({ key: key(), id: t.id ?? null, name: t.name, color: t.color, target_hours: t.target_hours }));
  return {
    name: d.name, start: d.start, end: d.end, weekday_minutes: d.weekday_minutes, weekend_minutes: d.weekend_minutes,
    revision_weekdays: [...d.revision_weekdays],
    tracks,
    custom_days: d.custom_days.map(c => ({ ...c, key: key() })),
    groups: d.groups.map(g => ({
      key: key(), id: g.id ?? null, on: true, open: false, name: g.name,
      track: g.track_index === null ? null : tracks[g.track_index]?.key ?? null, items: g.items.map(toItem),
    })),
  };
}

export function blankPlan(): WPlan {
  const start = ymd();
  return {
    name: '', start, end: addDays(start, 59), weekday_minutes: 120, weekend_minutes: 300, revision_weekdays: [2, 6],
    tracks: [newTrack(0, 'Revision', 20)], custom_days: [], groups: [],
  };
}

export const newTrack = (i: number, name = '', hours = 0): WTrack => ({ key: key(), id: null, name, color: COLORS[i % COLORS.length], target_hours: hours });
export const newCustom = (start: string): WCustom => ({ key: key(), label: '', start, end: start, minutes: 0 });
export const newGroup = (name: string, track: number | null): WGroup => ({ key: key(), id: null, on: true, open: true, name, track, items: [] });
export const newItem = (title = '', due = ''): WItem => ({ key: key(), id: null, on: true, open: false, title, src: '', due, subs: [] });

const itemOut = (i: WItem): ItemDraft => ({
  id: i.id, title: i.title.trim(), src: i.src.trim(), due: i.due || null, ai: !!i.ai, subs: i.subs.filter(s => s.on).map(itemOut),
});

/** The draft the API takes. Unchecked groups, items and sub-items are left out. */
export function toDraft(p: WPlan): PlanDraft {
  const index = new Map(p.tracks.map((t, i) => [t.key, i]));
  return {
    name: p.name.trim(), start: p.start, end: p.end, weekday_minutes: +p.weekday_minutes, weekend_minutes: +p.weekend_minutes,
    revision_weekdays: [...p.revision_weekdays].sort(),
    tracks: p.tracks.map(t => ({ id: t.id, name: t.name.trim(), color: t.color, target_hours: +t.target_hours || 0 })),
    custom_days: p.custom_days.map(({ label, start, end, minutes }) => ({ label: label.trim(), start, end, minutes: +minutes || 0 })),
    groups: p.groups.filter(g => g.on).map(g => ({
      id: g.id, name: g.name.trim(), track_index: g.track === null ? null : index.get(g.track) ?? null, items: g.items.filter(i => i.on).map(itemOut),
    })),
  };
}

// ---------- facts shown while editing ----------
export function planDays(p: WPlan): number {
  return p.start && p.end && p.end >= p.start ? daysBetween(p.start, p.end) + 1 : 0;
}

export function availableMinutes(p: WPlan): number {
  let total = 0;
  for (let d = p.start, n = planDays(p); n > 0; n--, d = addDays(d, 1)) {
    const c = p.custom_days.find(x => x.start && x.end && x.start <= d && d <= x.end);
    const wd = parse(d).getDay();
    total += c ? +c.minutes || 0 : wd === 0 || wd === 6 ? +p.weekend_minutes || 0 : +p.weekday_minutes || 0;
  }
  return total;
}

export function countItems(items: WItem[]): { items: number; subs: number } {
  const subs = (i: WItem): number => i.subs.filter(s => s.on).reduce((a, s) => a + 1 + subs(s), 0);
  const on = items.filter(i => i.on);
  return { items: on.length, subs: on.reduce((a, i) => a + subs(i), 0) };
}

/** First problem that blocks moving past a step, or '' when the step is fine. */
export function stepError(p: WPlan, step: number): string {
  if (step === 0) {
    if (!p.name.trim()) return 'Give the plan a name.';
    if (!p.start || !p.end || p.end < p.start) return 'The end date must be on or after the start date.';
    if (planDays(p) > 731) return 'Plans can be at most two years long.';
    if (p.custom_days.some(c => !c.start || !c.end || c.end < c.start)) return 'Each custom day range needs a start and an end on or after it.';
  }
  if (step === 1 && p.tracks.some(t => !t.name.trim())) return 'Every track needs a name.';
  if (step === 2) {
    const bad = (items: WItem[]): string => {
      for (const i of items.filter(x => x.on)) {
        if (!i.title.trim()) return 'Every checked item needs a title.';
        if (i.src.trim() && !/^https?:\/\//.test(i.src.trim())) return `The link for "${i.title}" must start with https://`;
        const s = bad(i.subs);
        if (s) return s;
      }
      return '';
    };
    for (const g of p.groups.filter(x => x.on)) {
      if (!g.name.trim()) return 'Every checked group needs a name.';
      const s = bad(g.items);
      if (s) return s;
    }
  }
  return '';
}
