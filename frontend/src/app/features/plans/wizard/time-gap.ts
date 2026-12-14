import { addDays, fmt } from '../../../core/dates';
import { WPlan, availableMinutes, planDays } from './model';

/** One way to close the gap between track targets and the time the plan has. */
export interface GapFix {
  title: string;
  detail: string;
  apply: (p: WPlan) => void;
}

const MAX_DAY_MINUTES = 1440;
const MAX_PLAN_DAYS = 731;
const STEP_MINUTES = 15;

export const availableHours = (p: WPlan) => Math.round(availableMinutes(p) / 60);
export const targetHours = (p: WPlan) => p.tracks.reduce((a, t) => a + (+t.target_hours || 0), 0);
export const gapHours = (p: WPlan) => Math.max(targetHours(p) - availableHours(p), 0);

const fits = (p: WPlan) => targetHours(p) <= availableHours(p);
const copy = (p: WPlan): WPlan => structuredClone(p);

/**
 * Ways to make the track targets fit the plan's time, each checked on a copy of the plan
 * so only changes that really close the gap are offered. Empty when the plan already fits.
 */
export function gapFixes(p: WPlan): GapFix[] {
  const gap = gapHours(p);
  if (!gap) return [];
  const fixes: GapFix[] = [];
  const avail = availableHours(p);
  const target = targetHours(p);

  // 1. Scale every target down by the same share.
  if (avail > 0) {
    const scaled = p.tracks.map(t => Math.floor((+t.target_hours || 0) * avail / target));
    const changed = p.tracks.map((t, i) => ({ t, to: scaled[i] })).filter(x => x.to !== (+x.t.target_hours || 0));
    if (changed.length) {
      fixes.push({
        title: 'Scale every track down to fit',
        detail: changed.map(x => `${x.t.name || 'Untitled'} ${x.t.target_hours} → ${x.to} h`).join(', '),
        apply: q => q.tracks.forEach((t, i) => (t.target_hours = scaled[i])),
      });
    }
  }

  // 2. Take the whole gap from the biggest track.
  const biggest = [...p.tracks].sort((a, b) => (+b.target_hours || 0) - (+a.target_hours || 0))[0];
  if (biggest && (+biggest.target_hours || 0) >= gap) {
    const to = (+biggest.target_hours || 0) - gap;
    fixes.push({
      title: `Trim ${biggest.name || 'the biggest track'} by ${gap} h`,
      detail: `${biggest.name || 'Untitled'} ${biggest.target_hours} → ${to} h, other tracks unchanged`,
      apply: q => {
        const t = q.tracks.find(x => x.key === biggest.key);
        if (t) t.target_hours = to;
      },
    });
  }

  // 3 and 4. Study a little longer on weekdays, or on weekends.
  for (const field of ['weekday_minutes', 'weekend_minutes'] as const) {
    const from = +p[field] || 0;
    const trial = copy(p);
    let to = from;
    while (!fits(trial) && to < MAX_DAY_MINUTES) {
      to = Math.min(to + STEP_MINUTES, MAX_DAY_MINUTES);
      trial[field] = to;
    }
    if (fits(trial) && to > from) {
      const label = field === 'weekday_minutes' ? 'weekday' : 'weekend';
      fixes.push({
        title: `Add ${to - from} min a ${label}`,
        detail: `${cap(label)} time ${from} → ${to} min a day`,
        apply: q => (q[field] = to),
      });
    }
  }

  // 5. Give the plan more days.
  if (p.end) {
    const trial = copy(p);
    let extra = 0;
    while (!fits(trial) && planDays(trial) < MAX_PLAN_DAYS) {
      extra++;
      trial.end = addDays(p.end, extra);
    }
    if (fits(trial) && extra > 0) {
      const end = trial.end;
      fixes.push({
        title: `Extend the plan by ${extra} day${extra === 1 ? '' : 's'}`,
        detail: `End date ${fmt(p.end)} → ${fmt(end, true)}`,
        apply: q => (q.end = end),
      });
    }
  }

  return fixes;
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
