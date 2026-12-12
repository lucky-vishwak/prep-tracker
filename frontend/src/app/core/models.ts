export interface User { id: string; email: string; name: string; picture: string; }
export interface TokenOut { access_token: string; user: User; }

export interface Track { id?: string; name: string; color: string; target_hours: number; }
export interface Period { id?: string; label: string; start: string; end: string; minutes: number; }

export interface Plan {
  id: string;
  name: string;
  start: string;
  target: string;
  weekday_minutes: number;
  weekend_minutes: number;
  gaps: number[];
  tracks: Required<Track>[];
  periods: Period[];
}
export type PlanIn = Omit<Plan, 'id' | 'tracks'> & { tracks: Track[] };

export interface Item {
  id: string;
  track_id: string | null;
  group: string;
  title: string;
  due: string | null;
  done: boolean;
  done_at: string | null;
  position: number;
}

export interface DayLog { day: string; minutes: Record<string, number>; note: string; }

export interface Card {
  id: string;
  track_id: string | null;
  title: string;
  note: string;
  step: number;
  next_review: string | null;
  last_reviewed: string | null;
}

export interface HeatDay { day: string; minutes: number; target: number; special: boolean; }
export interface TrackStat {
  track_id: string; name: string; color: string; hours: number; target_hours: number;
  items_done: number; items_total: number; overdue: number;
}
export interface Summary {
  today: string; plan_day: number; total_days: number; days_left: number;
  hours_logged: number; hours_target: number; items_done: number; items_total: number;
  streak: number; cards_due: number; heat: HeatDay[]; tracks: TrackStat[];
}

export interface PlanExport {
  plan: PlanIn;
  items: { title: string; track: string; group: string; due: string | null; done: boolean }[];
}
export interface Starter { key: string; name: string; }
