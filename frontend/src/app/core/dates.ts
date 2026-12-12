const pad = (n: number) => String(n).padStart(2, '0');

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

export function fmt(s: string | null | undefined): string {
  return s ? parse(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
}

export function hm(min: number): string {
  return min >= 60 ? `${Math.round(min / 6) / 10} h` : `${min} min`;
}
