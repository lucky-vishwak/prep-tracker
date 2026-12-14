import { LinkKind } from '../../../core/models';

export const MAX_TEXT = 8000;

export const EXAMPLE = `I'm preparing for GenAI / Applied AI engineer interviews. I want to be ready in 8 weeks.
Split time 50-50 between DSA and AI, and keep time to revise: I forget older topics.
Weekdays I have about 2.5 hours, weekends 6 hours. I'm on leave for a week in the middle and can do 8 hours a day then.

DSA: Striver's A2Z sheet https://takeuforward.org/strivers-a2z-dsa-course
AI: Karpathy's Zero to Hero https://karpathy.ai/zero-to-hero.html
His GPT video, I want to code along: https://www.youtube.com/watch?v=kCc8FmEb1nY
Hugging Face agents course https://huggingface.co/learn/agents-course`;

export const PLACEHOLDER = `e.g. I want to get ready for backend interviews in 6 weeks. Weekdays 2 hours, weekends 5. Off on 14-16 Jan.
DSA from Striver's sheet: https://…
System design: https://…`;

export const PACES = [
  { v: '1', label: 'Same as the video, just watching' },
  { v: '1.5', label: '1.5× its length, with notes' },
  { v: '2', label: '2× its length, coding along' },
] as const;

export interface Check { label: string; note: string; state: 'ok' | 'missing' | 'optional'; }

/** What the compose screen can already tell from the text, before any model is asked. */
export function checks(text: string, links: number): { list: Check[]; goal: boolean; when: boolean } {
  const has = (re: RegExp) => re.test(text);
  const goal = has(/interview|role|job|exam|certif|learn|prepar|\bprep\b|study|switch|crack/i);
  const when = has(/\b\d+\s*(week|month|day)s?\b|\b\d{1,2}(st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b|\d{4}-\d{2}-\d{2}|\b(next|this) (week|month)\b/i);
  const time = has(/\b\d+(\.\d+)?\s*(h|hr|hrs|hour|hours|min|mins|minutes)\b/i);
  const off = has(/leave|holiday|vacation|\boff\b|break|trip|travel/i);
  const rev = has(/revis/i);
  const ck = (ok: boolean, label: string, yes: string, no: string, optional = false): Check =>
    ({ label, note: ok ? yes : no, state: ok ? 'ok' : optional ? 'optional' : 'missing' });
  return {
    goal, when,
    list: [
      ck(goal, 'Goal', 'found', 'What are you preparing for?'),
      ck(when, 'Dates', 'found', 'Add a start, an end or a length'),
      ck(time, 'Daily time', 'found', "I'll use 2 h weekdays, 5 h weekends", true),
      ck(off, 'Days off', 'found', 'None mentioned', true),
      ck(links > 0, 'Sources', `${links} link${links === 1 ? '' : 's'}`, 'None, it will suggest some', true),
      ck(rev, 'Revision', 'wanted', "I'll add Wed and Sun", true),
    ],
  };
}

export function linksIn(text: string, limit = 12): string[] {
  const out: string[] = [];
  for (const m of text.match(/https?:\/\/[^\s<>()"']+/g) ?? []) {
    const u = m.replace(/[.,;:!?\]]+$/, '');
    if (!out.includes(u)) out.push(u);
  }
  return out.slice(0, limit);
}

export function hostOf(url: string): { host: string; path: string } {
  try { const u = new URL(url); return { host: u.hostname.replace(/^www\./, ''), path: u.pathname + u.search }; } catch { return { host: url, path: '' }; }
}

export function kindOf(url: string, kinds: LinkKind[]): LinkKind {
  return kinds.find(k => new RegExp(k.pattern, 'i').test(url)) ?? { pattern: '', kind: 'Web page', note: 'Public page', level: 'ok' };
}

export const isVideo = (url: string) => /youtube\.com|youtu\.be/i.test(url);

export function fmtMinutes(m: number): string {
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return h ? `${h} h${r ? ` ${r} m` : ''}` : `${r} m`;
}

export function fmtElapsed(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "5:30 am" in the viewer's time zone. */
export function resetTime(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return sameDay ? t : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${t}`;
}

/** Shared look for the Create with AI screens (from the AiPlanner artboard). */
export const AI_STYLES = `
  :host{display:flex;flex-direction:column;min-height:100%;font-size:15px;line-height:1.5}
  .pad{flex:1;padding:24px 28px;display:flex;flex-direction:column;gap:18px}
  h3{margin:0;font:600 20px/1.2 var(--display)}
  .sub{margin:4px 0 0;font-size:14px;color:var(--mute)}
  .foot{position:sticky;bottom:0;z-index:2;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:16px 28px;border-top:1px solid var(--line);background:var(--soft)}
  .foot .btns{display:flex;flex-wrap:wrap;gap:10px}
  .b{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:44px;padding:0 18px;border:1px solid var(--line);border-radius:7px;background:var(--surface);font-weight:500;cursor:pointer;text-decoration:none;color:var(--ink);white-space:nowrap}
  .b:hover{background:var(--panel2)}
  .b.out{border-color:var(--ink);font-weight:600}
  .b.pri{border:0;background:var(--ink);color:var(--on-ink);font-weight:600;padding:0 20px}
  .b.pri:hover{opacity:.9}
  .b.pri[aria-disabled=true],.b.pri:disabled{background:var(--faint);cursor:not-allowed}
  .b.sm{height:34px;padding:0 12px;font-size:13px}
  .pill-b{height:34px;padding:0 12px;border:1px solid var(--line);border-radius:17px;background:var(--surface);font-size:13px;cursor:pointer}
  .pill-b:hover{background:var(--panel2)}
  .box{border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
  .bh{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
  .bh b{font-size:14px}
  .bh span{font-size:12px;color:var(--mute)}
  .link{color:var(--link);text-decoration:underline;text-underline-offset:2px}
  details{border:1px solid var(--line);border-radius:10px;padding:0 16px}
  summary{cursor:pointer;min-height:46px;display:flex;align-items:center;font-weight:600;font-size:14px}
  .in{font-size:15px}
  @media(max-width:640px){.pad,.foot{padding-left:18px;padding-right:18px}}
`;
