// Mirrors the API's schemas (backend/app/schemas).

export type Theme = 'light' | 'dark' | 'system';

export interface Profile {
  display_name: string;
  current_role: string;
  target_role: string;
  years_experience: number | null;
  timezone: string;
  linkedin: string;
  github: string;
}

export interface Preferences {
  theme: Theme;
  density: 'comfortable' | 'compact';
  week_start: 'monday' | 'sunday';
  revision_reminder: string;
  log_reminder: string;
  email_reminders: boolean;
  weekly_summary: boolean;
}

export interface Account {
  id: string;
  email: string;
  name: string;
  picture: string;
  active_plan_id: string | null;
  profile: Profile;
  preferences: Preferences;
}

export interface TokenOut { access_token: string; account: Account; }

// ---------- plan drafts (what the wizard edits) ----------
export interface TrackDraft { id?: string | null; name: string; color: string; target_hours: number; }
export interface CustomDayDraft { label: string; start: string; end: string; minutes: number; }
export interface ItemDraft { id?: string | null; title: string; src: string; due?: string | null; subs: ItemDraft[]; }
export interface GroupDraft { id?: string | null; name: string; track_index: number | null; items: ItemDraft[]; }
export interface PlanDraft {
  name: string;
  start: string;
  end: string;
  weekday_minutes: number;
  weekend_minutes: number;
  revision_weekdays: number[]; // 0 = Monday … 6 = Sunday
  tracks: TrackDraft[];
  custom_days: CustomDayDraft[];
  groups: GroupDraft[];
}

// ---------- plans ----------
export interface TrackProgress { id: string; name: string; color: string; hours: number; target_hours: number; }
export interface PlanCard {
  id: string; name: string; start: string; end: string; active: boolean;
  plan_day: number; total_days: number; days_left: number;
  hours_logged: number; hours_target: number; items_done: number; items_total: number;
  tracks: TrackProgress[];
}
export interface TemplateCard { key: string; name: string; description: string; days: number; tracks: number; items: number; sub_items: number; }

// ---------- dashboard ----------
export interface HeatDay { day: string; minutes: number; target: number; special: boolean; }
export interface TrackStat extends TrackProgress {
  items_done: number; items_total: number; subs_done: number; subs_total: number; overdue: number;
}
export interface DueItem { id: string; title: string; due: string; track: string; color: string; subs_done: number; subs_total: number; next_sub: string; }
export interface Dashboard {
  plan: PlanCard;
  today: string;
  target_today: number;
  logged_today: number;
  streak: number;
  heat: HeatDay[];
  tracks: TrackStat[];
  due_soon: DueItem[];
  next_custom: CustomDayDraft | null;
  revision_topics: number;
  revision_minutes: number;
}
export interface DayLog { day: string; minutes: Record<string, number>; note: string; target: number; }

// ---------- board ----------
export interface BoardNode {
  id: string; title: string; src: string; due: string | null; done: boolean;
  subs_done: number; subs_total: number; children: BoardNode[];
}
export interface BoardGroup { id: string; name: string; track_id: string | null; track: string; color: string; items: BoardNode[]; }
export interface Track { id: string; name: string; color: string; target_hours: number; }
export interface Board { tracks: Track[]; groups: BoardGroup[]; }

// ---------- revision ----------
export interface ScheduleEntry { topic: string; kind: 'new' | 'again' | 'sweep'; pass_no: number; minutes: number; }
export interface ScheduleDay { day: string; budget: number; minutes: number; final: boolean; entries: ScheduleEntry[]; }
export interface Schedule {
  days: ScheduleDay[]; revision_days: number; total_minutes: number; topics: number; per_topic: number;
  budget_note: string; warning: string;
}
export interface SessionTopic {
  entry_id: string; item_id: string; title: string; src: string; track: string; color: string;
  kind: 'new' | 'again' | 'sweep'; pass_no: number; minutes: number; done: boolean;
  tasks: { title: string; src: string }[]; next_day: string | null;
}
export interface RevisionView {
  today: string; session_day: string | null; is_today: boolean; topics: SessionTopic[];
  upcoming: { day: string; budget: number; minutes: number; entries: ScheduleEntry[] }[];
  revision_days: number; weekdays: number[];
}

// ---------- LLM configs ----------
export interface ProviderExtra {
  key: string; label: string; kind: 'text' | 'select'; options?: [string, string][];
  placeholder?: string; help?: string; required?: boolean; when?: string;
}
export interface Provider {
  key: string; label: string; short: string; color: string; model_label: string; models: string[];
  key_label: string; key_placeholder: string; key_help: string; base_url: string; limit: string; best: string;
  extras: ProviderExtra[];
}
export interface LlmConfig {
  id: string; name: string; provider: string; model: string; extras: Record<string, string>;
  key_last4: string; limit: string; created_at: string;
}
export interface LlmIn { name: string; provider: string; model: string; extras: Record<string, string>; api_key: string; }
