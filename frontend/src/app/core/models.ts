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
export interface ItemDraft { id?: string | null; title: string; src: string; due?: string | null; ai?: boolean; subs: ItemDraft[]; }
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
  id: string; title: string; src: string; due: string | null; done: boolean; ai?: boolean;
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

// ---------- LLM status, routing and Create with AI ----------
export interface LlmState { state: 'untested' | 'testing' | 'ok' | 'limit' | 'failed'; note: string; tested_at: string | null; }
export interface LlmUsage { used: number; limit: number; per: string; rpm: number; reset: string; out_until: string | null; }
export interface LlmFull extends LlmConfig {
  display: string; color: string; kind: 'chat' | 'rerank'; ctx: number; speed: string; status: LlmState; usage: LlmUsage;
}
export type Cond = 'rate' | 'daily' | 'timeout' | 'error' | 'bad';
export interface FlowNode { config_id: string; conds: Record<Cond, boolean>; share: number; }
export interface Flow { strategy: 'order' | 'spread' | 'size'; final: 'pause' | 'retry' | 'stop'; threshold: '8' | '32' | '100'; lanes: FlowNode[][]; }
export interface Job { key: 'plan' | 'read' | 'quick' | 'embed'; label: string; sub: string; kind: 'chat' | 'rerank'; needs: string; }
export interface Routing { jobs: Job[]; flows: Record<string, Flow>; saved: boolean; problems: Record<string, string[]>; defaults: Record<string, Flow>; }
export interface RouteAttempt { config_id: string; model: string; outcome: 'ok' | 'skipped' | Cond; message: string; ms?: number; until?: string; }
export interface RouteTest { ok: boolean; attempts: RouteAttempt[]; requests: number; seconds: number; }

export interface AiReady { has_keys: boolean; chain: { name: string; color: string; config_id: string }[]; left_today: number; }
export interface AiRunIn { text: string; off_links: string[]; open_links: boolean; web_search: boolean; pace: '1' | '1.5' | '2'; today: string; }
export interface AiChapter { at: string; title: string; len: string; study: string; }
export interface AiStep {
  id: string; kind: 'read' | 'source' | 'search' | 'board' | 'rev' | 'fit' | 'route';
  title: string; state: 'waiting' | 'running' | 'ask' | 'ok' | 'warn' | 'fail';
  model?: string; color?: string; took?: number; started?: string;
  url?: string; page_title?: string; outline?: string[]; kind_label?: string;
  video?: boolean; chapters?: AiChapter[]; vid_len?: string; vid_meta?: string;
  thought?: string; result?: string; chips?: string[];
  ask?: { title: string; why: string; url: string; host: string } | null;
}
export interface AiAttention { text: string; action: string; do: 'step1' | 'step2' | 'step3' | 'remove'; url?: string; level: 'fail' | 'warn'; }
export interface AiSource { url: string; host: string; used: string; status: string; level: 'ok' | 'warn' | 'fail' | 'searched'; }
export interface AiResult {
  draft: PlanDraft; assumptions: string[]; attention: AiAttention[]; sources: AiSource[]; elapsed: number; thought: string;
  stats: { days: number; topics: number; subs: number; available_hours: number; target_hours: number; revision_days: number; revision_minutes: number };
}
export interface AiFailure {
  kind?: 'limits' | 'error'; job?: string; stage?: string; kept?: number; reset?: string | null; message?: string;
  exhausted?: { name: string; color: string; why: string; reset: string; outcome: string }[];
}
export interface AiRun {
  id: string; status: 'running' | 'waiting' | 'review' | 'error' | 'scheduled' | 'stopped' | 'done';
  input: AiRunIn; trace: AiStep[]; result: AiResult | Record<string, never>; failure: AiFailure;
  requests: number; resume_at: string | null; created_at: string; updated_at: string; live: boolean;
}
export interface LinkKind { pattern: string; kind: string; note: string; level: 'ok' | 'warn'; }
