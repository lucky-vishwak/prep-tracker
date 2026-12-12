const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** ISO weekday labels as the API uses them: 0 = Monday … 6 = Sunday. */
export const ISO_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Local calendar date as YYYY-MM-DD (never toISOString, which is UTC). */
export function ymd(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse YYYY-MM-DD as a local date (date-only strings otherwise parse as UTC). */
export function parse(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number): string {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parse(b).getTime() - parse(a).getTime()) / 864e5);
}

/** "12 Dec" or, with the year, "12 Dec 2026". */
export function fmt(s: string | null | undefined, year = false): string {
  if (!s) return '';
  const d = parse(s);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}`;
}

/** "Sun 13 Dec". */
export function fmtDay(s: string): string {
  const d = parse(s);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function hm(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 6) / 10;
  return `${h} h`;
}

/** Host part of a link, for compact display ("leetcode.com"). */
export function host(url: string): string {
  const m = /^https?:\/\/(www\.)?([^/]+)/.exec(url ?? '');
  return m ? m[2] : url;
}
